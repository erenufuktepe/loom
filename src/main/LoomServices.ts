import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AttachmentInput } from '@shared/attachments'
import type {
  CompareScope,
  ExternalSession,
  CompareSides,
  ChatChoices,
  FileChange,
  FolderListing,
  KubeFolder,
  Host,
  Job,
  LoomEvent,
  ModelOption,
  NewJobInput,
  Project,
  ProjectLists,
  ProjectRoot,
  RemoteFolder,
  ServerInput,
  ServerResult,
  RepoInfo,
  SaveResult,
  AuthState,
  SkillInfo,
  TranscriptEntry,
} from '@shared/models'
import { AgentSession, errorMessage, type QueryFn } from './agent/AgentSession'
import { ClaudeProbe, type ProbeHost } from './agent/ClaudeProbe'
import { GeneralChatTools } from './agent/GeneralChatTools'
import { PermissionBroker } from './agent/PermissionBroker'
import { SessionTitles } from './agent/SessionTitles'
import { ExternalSessions } from './sessions/ExternalSessions'
import type { LoomDatabase } from './db/LoomDatabase'
import { FileConflictError } from './files/FileService'
import { GitHubService } from './github/GitHubService'
import type { Handlers } from './ipc/registerHandlers'
import type { ToolCaller } from './jira/AtlassianMcpClient'
import { JiraService, type JiraAuth } from './jira/JiraService'
import { AttachmentStore } from './jobs/AttachmentStore'
import { conversationFileName, conversationMarkdown } from './jobs/conversationMarkdown'
import { JobManager, type SessionContext } from './jobs/JobManager'
import { JobStore } from './jobs/JobStore'
import type { CoderCli } from './machines/CoderCli'
import { parseAddress } from './machines/sshConfig'
import { ServerProblemError, SshServers } from './machines/SshServers'
import type { HostStore } from './machines/HostStore'
import { KerberosService, type SecretValues } from './kerberos/KerberosService'
import { KubeConfigService } from './kube/KubeConfigService'
import type { Machine, ProcessMachine } from './machines/Machine'
import { nameOf, type MachineRegistry, type MachineTools } from './machines/MachineRegistry'
import { checkRemoteClaude, killStale, remoteSpawner, type RemoteClaude } from './machines/remoteClaude'
import { mapLimit } from './platform/mapLimit'
import { ProjectStore } from './projects/ProjectStore'
import { ChatChoicesSetting } from './settings/ChatChoicesSetting'
import { SettingsStore } from './settings/SettingsStore'

const RESCAN_INTERVAL_MS = 2000
/** Workspaces scanned at once; each scan checks several repos at once itself. */
const MAX_SCANS = 4
/** Window focus retries a workspace it couldn't connect to at most this often. */
const RECONNECT_INTERVAL_MS = 60_000

const isWorking = (status: Job['status']) => status === 'running' || status === 'needs-approval' || status === 'queued'

export interface ServiceHost {
  emit(event: LoomEvent): void
  pickFolder(title?: string): Promise<string | null>
  pickFile(title?: string): Promise<string | null>
  /** Asks where to save a file, offering `name`; null when cancelled. */
  pickSaveFile(title: string, name: string): Promise<string | null>
  /** Clicking the notification opens job `jobId`. */
  notify(title: string, body: string, jobId: string): void
  openFolder(path: string): Promise<void>
  /** Opens a URL in the app that handles it (VS Code for a workspace folder). */
  openExternal(url: string): Promise<void>
  /** Asks a yes/no question in a native dialog. */
  confirm(question: { message: string; detail: string; confirmLabel: string }): Promise<boolean>
}

export interface LoomServicesOptions {
  database: LoomDatabase
  queryFn: QueryFn
  host: ServiceHost
  atlassian: { mcp: ToolCaller; auth: JiraAuth }
  /** The tools for each project's machine: this computer or another. */
  machines: MachineRegistry
  hosts: HostStore
  coder: CoderCli
  /** Your own servers, over SSH. */
  servers?: SshServers
  github?: GitHubService
  /** Claude Code's session titles; tests pass a fake. */
  titles?: Pick<SessionTitles, 'read' | 'rename'>
  now?: () => number
  claudeExecutable?: string
  /** Reads repos' Claude Code sessions that Loom didn't start; default reads them on each project's machine. */
  externalSessions?: Pick<ExternalSessions, 'list' | 'transcript'>
  /** Encrypted secrets (Kerberos passwords); default keeps them in memory only. */
  secrets?: SecretValues
  /** The empty folder standup jobs run in, on this computer; default `<tmp>/loom-standup`. */
  standupFolder?: string
  /** Where a general chat runs when no folder of repos is linked; default `<tmp>/loom-general`. */
  generalFolder?: string
  /** Where files sent with messages are kept, a folder per job; default `<tmp>/loom-attachments`. */
  attachmentsFolder?: string
}

/** Builds the main-process object graph and exposes it as IPC handlers. */
export class LoomServices {
  readonly projects: ProjectStore
  readonly jobs: JobStore
  readonly broker: PermissionBroker
  readonly manager: JobManager
  readonly probe: ClaudeProbe
  readonly settings: SettingsStore
  private readonly kerberos: KerberosService
  private readonly kube: KubeConfigService
  readonly chatChoices: ChatChoicesSetting
  readonly jira: JiraService
  readonly github: GitHubService
  private readonly hosts: HostStore
  private readonly machines: MachineRegistry
  private readonly coder: CoderCli
  private readonly servers: SshServers
  private readonly host: ServiceHost
  /** Jobs whose last message's files are being read to send it again. */
  private readonly retrying = new Set<string>()
  private readonly titles: Pick<SessionTitles, 'read' | 'rename'>
  private readonly now: () => number
  private readonly standupFolder: string
  private readonly generalFolder: string
  private readonly attachments: AttachmentStore
  private readonly generalTools: GeneralChatTools
  private readonly externalSessions: Pick<ExternalSessions, 'list' | 'transcript'>
  private lastScanAt: number | null = null
  private scans = 0
  /** When each machine was last tried by itself; Infinity: not again until you do something. */
  private readonly connectTriedAt = new Map<string, number>()
  /** Each workspace's Claude Code, checked once per run of Loom (a failed check is tried again). */
  private readonly remoteClaude = new Map<string, Promise<RemoteClaude>>()

  constructor(options: LoomServicesOptions) {
    const { database, queryFn, host, atlassian, github, claudeExecutable } = options
    this.host = host
    this.machines = options.machines
    this.hosts = options.hosts
    this.coder = options.coder
    const secrets = options.secrets ?? memorySecrets()
    this.servers = options.servers ?? new SshServers({ secrets })
    this.titles = options.titles ?? new SessionTitles()
    this.now = options.now ?? Date.now
    this.standupFolder = options.standupFolder ?? join(tmpdir(), 'loom-standup')
    this.generalFolder = options.generalFolder ?? join(tmpdir(), 'loom-general')
    this.attachments = new AttachmentStore(options.attachmentsFolder ?? join(tmpdir(), 'loom-attachments'))
    this.externalSessions =
      options.externalSessions ??
      new ExternalSessions({
        machine: async (hostId) => (await this.machines.tools(hostId)).machine,
        knownSessionIds: () => new Set(this.jobs.list().flatMap((job) => (job.sessionId ? [job.sessionId] : []))),
      })
    this.github = github ?? new GitHubService()
    this.settings = new SettingsStore(database)
    this.kerberos = new KerberosService(this.settings, secrets, async (hostId) => {
      const { machine } = await this.machines.tools(hostId)
      if (!canSpawn(machine)) throw new Error("Loom can't run kinit on this machine.")
      return machine
    })
    this.kube = new KubeConfigService({
      settings: this.settings,
      machine: async (hostId) => (await this.machines.tools(hostId)).machine,
      pickFile: () => host.pickFile('Choose a kubeconfig'),
      pickFolder: () => host.pickFolder('Choose a folder of kubeconfigs'),
    })
    this.chatChoices = new ChatChoicesSetting(this.settings)
    this.jira = new JiraService(atlassian.mcp, this.settings, atlassian.auth, (status) =>
      host.emit({ type: 'jira', status }),
    )
    this.projects = new ProjectStore(database)
    this.jobs = new JobStore(database)
    this.jobs.resetInterrupted()
    this.probe = new ClaudeProbe(queryFn, claudeExecutable)
    this.broker = new PermissionBroker({
      requested: (request) => {
        host.emit({ type: 'permission', request })
        this.manager.permissionChanged(request.jobId)
        host.notify('Approval needed', `${request.toolName} is waiting for you`, request.jobId)
      },
      resolved: (request) => {
        host.emit({ type: 'permission-resolved', requestId: request.id })
        this.manager.permissionChanged(request.jobId)
      },
    })
    this.manager = new JobManager({
      jobs: this.jobs,
      projects: this.projects,
      broker: this.broker,
      claudeExecutable,
      chatChoices: () => this.chatChoices.get(),
      emit: (event) => host.emit(event),
      createSession: (config, onEvent) => new AgentSession(config, onEvent, queryFn),
      sessionContext: (job, project) => this.sessionContext(job, project),
      onTurnEnd: (job) => {
        // A job you stopped yourself is no news.
        if (job.lastOutcome !== 'stopped') {
          host.notify(job.title, job.lastOutcome === 'failed' ? 'Job failed' : 'Job finished', job.id)
        }
        void this.refreshTitle(job.id).catch(() => undefined)
      },
      onRemove: (job) => void this.removeAttachments(job).catch(() => undefined),
    })
    this.generalTools = new GeneralChatTools({
      repos: () => this.projects.list().map((project) => ({ ...project, where: this.machineName(project.hostId) })),
      jobs: () => this.jobs.list(),
      startJob: (input) => this.createJob(input),
      lastReply: (jobId) => lastReply(this.jobs.transcript(jobId)),
      ask: (jobId, toolName, input, title) => this.broker.ask(jobId, toolName, input, title),
    })
    this.machines.onConnectionLost((hostId) =>
      this.manager.connectionLost(hostId, this.hostName(hostId)),
    )
  }

  handlers(): Handlers {
    return {
      'auth.check': (hostId) => this.checkAuth(hostId ?? null),
      'projects.list': () => Promise.resolve(this.projectLists()),
      'projects.add': (target) => this.addProject(target),
      'projects.remove': (projectId) => this.removeProject(projectId),
      'projects.linkRoot': (target) => this.linkRoot(target),
      'projects.unlinkRoot': (rootId) => this.unlinkRoot(rootId),
      'projects.rescan': async () => {
        await this.rescan(true)
        this.emitProjects()
      },
      'projects.showHidden': (rootId) => {
        this.projects.showHidden(rootId)
        this.emitProjects()
        return Promise.resolve()
      },
      'projects.repo': (projectId) => this.repoInfo(projectId),
      'projects.changes': async (projectId) => {
        const project = this.requireProject(projectId)
        return (await this.toolsOf(project)).worktrees.projectChanges(project.path)
      },
      'skills.list': (projectId) => this.skills(projectId),
      'models.list': (projectId) => this.models(projectId),
      'kerberos.status': (hostId, readTicket = true) => {
        if (readTicket && hostId !== null && !this.machines.connected(hostId)) readTicket = false
        return this.kerberos.status(hostId, readTicket)
      },
      'kerberos.setup': (hostId, principal, password) => this.kerberos.setup(hostId, principal, password),
      'kerberos.renew': (hostId) => this.kerberos.renew(hostId),
      'kerberos.forget': (hostId) => Promise.resolve(this.kerberos.forget(hostId)),
      // Listing never connects to another machine; adding and saving do, like any other action on it.
      'kube.list': (hostId) => this.kubeList(hostId),
      'kube.addFolder': (hostId, path) => this.kube.addFolder(hostId, path),
      'kube.removeFolder': (hostId, path) => {
        this.kube.removeFolder(hostId, path)
        return this.kubeList(hostId)
      },
      'kube.save': (hostId, input) => this.kube.save(hostId, input),
      'kube.localFile': () => this.kube.localFile(),
      'coder.status': () => this.coder.status(),
      'coder.workspaces': () => this.coder.workspaces(),
      'hosts.list': () => Promise.resolve({ hosts: this.hosts.list(), states: this.machines.states() }),
      'hosts.add': (input) => Promise.resolve(this.hosts.add(input)),
      'hosts.connect': (input) => this.connectServer(input),
      'hosts.configured': () => Promise.resolve(this.servers.configured()),
      'hosts.pickKeyFile': () => this.host.pickFile('Choose a private key'),
      'hosts.reconnect': (hostId) => this.connectMachine(hostId),
      'hosts.remove': (hostId) => {
        this.hosts.remove(hostId)
        this.machines.disconnect(hostId)
        this.servers.forget(hostId)
        this.kerberos.forget(hostId)
        this.remoteClaude.delete(hostId)
        return Promise.resolve()
      },
      'hosts.start': async (hostId) => {
        await this.machines.start(hostId)
        void this.connectMachine(hostId)
      },
      'hosts.browse': (hostId, path, showHidden = false) => this.browse(hostId, path, showHidden),
      'jobs.list': () => Promise.resolve(this.jobs.list()),
      'jobs.create': (input) => this.createJob(input),
      'jobs.send': (jobId, text, attachments) => this.sendMessage(jobId, text, attachments ?? []),
      'jobs.image': (jobId, attachmentId) => this.attachments.image(this.requireJob(jobId).id, attachmentId),
      'jobs.retry': (jobId) => this.retry(jobId),
      'jobs.stop': (jobId) => this.manager.stop(jobId),
      'jobs.remove': (jobId) => this.removeJob(jobId),
      'jobs.setChoices': (jobId, patch) => this.setChoices(jobId, patch),
      'jobs.rename': (jobId, title) => this.renameJob(jobId, title),
      'jobs.markRead': (jobId) => Promise.resolve(this.manager.markRead(jobId)),
      'jobs.transcript': (jobId) => Promise.resolve(this.jobs.transcript(jobId)),
      'jobs.search': (query, projectId) => Promise.resolve(this.jobs.search(query, projectId)),
      'jobs.changes': (jobId) => this.changes(jobId),
      'jobs.openFolder': (jobId) => this.openFolder(jobId),
      'jobs.saveConversation': (jobId) => this.saveConversation(jobId),
      'files.list': async (scope) => {
        const { tools, root } = await this.filesRoot(scope)
        return tools.files.list(root)
      },
      'files.read': async (scope, path) => {
        const { tools, root } = await this.filesRoot(scope)
        return tools.files.read(root, path)
      },
      'files.write': async (scope, path, text, baseMtimeMs) => {
        const { tools, root } = await this.filesRoot(scope)
        return this.saveIn(tools, root, path, text, baseMtimeMs)
      },
      'compare.read': (scope, path, oldPath) => this.compareRead(scope, path, oldPath),
      'compare.save': async (scope, path, text, baseMtimeMs) => {
        const { tools, root } = await this.compareBase(scope)
        return this.saveIn(tools, root, path, text, baseMtimeMs)
      },
      'permissions.pending': () => Promise.resolve(this.broker.pendingRequests()),
      'permissions.respond': (requestId, decision) => Promise.resolve(this.broker.respond(requestId, decision)),
      'settings.chatChoices': () => Promise.resolve(this.chatChoices.get()),
      'github.pullRequests': () => this.github.pullRequests(),
      'standup.project': () => Promise.resolve(this.standupProject()),
      'general.project': (rootId) => Promise.resolve().then(() => this.generalProject(rootId)),
      'sessions.list': (projectId) => this.externalSessions.list(this.requireProject(projectId)),
      'sessions.import': (projectId, session) => this.importSession(projectId, session),
      'jira.status': () => Promise.resolve(this.jira.status()),
      'jira.connect': () => this.jira.connect(),
      'jira.cancelConnect': () => this.jira.cancelConnect(),
      'jira.selectSite': (siteId) => Promise.resolve(this.jira.selectSite(siteId)),
      'jira.disconnect': () => this.jira.disconnect(),
      'jira.cards': (refresh) => this.jira.cards(refresh),
      'jira.moveToInProgress': (key) => this.jira.moveToInProgress(key),
      'jira.moveTo': (key, status) => this.jira.moveTo(key, status),
    }
  }

  shutdown(): void {
    this.manager.shutdown()
    void this.jira.disconnectQuietly()
  }

  /** A local job runs in its folder here; a workspace job runs Claude Code in the workspace, holding its connection. */
  private sessionContext(job: Job, project: Project): SessionContext | Promise<SessionContext> {
    const cwd = job.worktree?.path ?? project.path
    const extras = this.projects.isGeneral(project.id)
      ? this.generalTools.extras(job.id, `${cwd} on ${this.machineName(project.hostId)}`)
      : undefined
    if (project.hostId === null) return { cwd, extras, additionalDirectories: [this.attachments.localFolder(job.id)] }
    return this.remoteSessionContext(project.hostId, job.id, cwd).then((context) => ({ ...context, extras }))
  }

  private machineName(hostId: string | null): string {
    return hostId === null ? 'this computer' : (this.hosts.get(hostId)?.label ?? 'another machine')
  }

  /**
   * The project a general chat runs in: the top of workspace `rootId` (on its machine), or with null Loom's own
   * folder on this computer.
   */
  private generalProject(rootId: string | null): string {
    let project: Project
    if (rootId === null) {
      mkdirSync(this.generalFolder, { recursive: true })
      project = this.projects.generalProject(this.generalFolder, null)
    } else {
      const root = this.projects.getRoot(rootId)
      if (!root) throw new Error('That workspace is no longer in Loom.')
      project = this.projects.generalProject(root.path, root.hostId)
    }
    this.emitProjects()
    return project.id
  }

  private async remoteSessionContext(hostId: string, jobId: string, cwd: string): Promise<SessionContext> {
    const { machine, claude } = await this.remoteLaunch(hostId)
    // A process left by a connection that dropped mid-turn would still be editing the same files.
    await killStale(machine, jobId)
    const additionalDirectories = [await this.attachments.remoteFolder(machine, jobId)]
    return {
      cwd,
      spawn: remoteSpawner(machine, jobId, claude.path),
      additionalDirectories,
      release: this.machines.hold(hostId),
    }
  }

  /** The workspace's machine and its checked Claude Code. */
  private async remoteLaunch(hostId: string): Promise<{ machine: ProcessMachine; claude: RemoteClaude }> {
    const label = nameOf(this.requireHost(hostId))
    const { machine } = await this.machines.tools(hostId)
    if (!canSpawn(machine)) throw new Error(`Loom can't start Claude Code on ${label}.`)
    let claude = this.remoteClaude.get(hostId)
    if (!claude) {
      const checking = checkRemoteClaude(machine, label)
      this.remoteClaude.set(hostId, checking)
      checking.catch(() => {
        if (this.remoteClaude.get(hostId) === checking) this.remoteClaude.delete(hostId)
      })
      claude = checking
    }
    return { machine, claude: await claude }
  }

  /** A probe on another machine; each probe has its own pid file, so it never touches a job's. */
  private async probeHost(hostId: string): Promise<{ on: ProbeHost; machine: ProcessMachine }> {
    const { machine, claude } = await this.remoteLaunch(hostId)
    return { machine, on: { hostId, spawn: remoteSpawner(machine, `probe-${randomUUID()}`, claude.path) } }
  }

  /** Who Claude Code is logged in as, on this computer or on another machine. */
  private async checkAuth(hostId: string | null): Promise<AuthState> {
    if (hostId === null) return this.probe.auth(homedir())
    try {
      const { machine, on } = await this.probeHost(hostId)
      // This computer's environment says nothing about the workspace's.
      return await this.probe.auth(await machine.homeDir(), {}, on)
    } catch (error) {
      return { status: 'error', message: errorMessage(error) }
    }
  }

  /** The skills Claude Code sees in a project's folder, on the project's machine. */
  private async skills(projectId: string): Promise<SkillInfo[]> {
    const project = this.requireProject(projectId)
    if (project.hostId === null) return this.probe.skills(project.path)
    return this.probe.skills(project.path, (await this.probeHost(project.hostId)).on)
  }

  /** The models Claude Code offers in a project's folder, on the project's machine. */
  private async models(projectId: string): Promise<ModelOption[]> {
    const project = this.requireProject(projectId)
    if (project.hostId === null) return this.probe.models(project.path)
    return this.probe.models(project.path, { on: (await this.probeHost(project.hostId)).on })
  }

  private async createJob(input: NewJobInput): Promise<Job> {
    this.manager.validate(input)
    const project = this.requireProject(input.projectId)
    const tools = input.branch?.trim() ? await this.toolsOf(project) : null
    const worktree = tools && input.branch ? await tools.worktrees.create(project.path, input.branch) : null
    const jobId = randomUUID()
    let job: Job
    try {
      const files = input.attachments?.length
        ? await this.attachments.save(jobId, input.attachments, await this.remoteOf(project))
        : null
      job = this.manager.create(input, worktree, files ? { jobId, files } : undefined)
    } catch (error) {
      if (input.attachments?.length) await this.dropAttachments(jobId, project)
      if (worktree) await tools?.worktrees.remove(project.path, worktree, true).catch(() => undefined)
      throw error
    }
    if (job.jiraKey) this.jira.rememberFolder(job.jiraKey, job.projectId)
    this.rememberChoices(job)
    return job
  }

  /** Files are stored on the job's machine first, so a failure there rejects and nothing is sent. */
  private async sendMessage(jobId: string, text: string, inputs: AttachmentInput[]): Promise<void> {
    if (inputs.length === 0) return this.manager.send(jobId, text)
    const project = this.requireProject(this.requireJob(jobId).projectId)
    const files = await this.attachments.save(jobId, inputs, await this.remoteOf(project))
    if (!this.jobs.get(jobId)) {
      // Deleted while the files were copied.
      await this.dropAttachments(jobId, project)
      throw new Error('Job not found')
    }
    this.manager.send(jobId, text, files)
  }

  /** Sends the job's last message again, files included. Does nothing while it works, so two clicks send it once. */
  private async retry(jobId: string): Promise<void> {
    const working = () => isWorking(this.requireJob(jobId).status)
    const last = this.jobs.lastUserMessage(jobId)
    if (!last || working() || this.retrying.has(jobId)) return
    if (!last.attachments?.length) return this.manager.send(jobId, last.text)
    const project = this.requireProject(this.requireJob(jobId).projectId)
    this.retrying.add(jobId)
    try {
      const files = await this.attachments.load(jobId, last.attachments, await this.remoteOf(project))
      // You may have sent something else meanwhile.
      if (!working()) this.manager.send(jobId, last.text, files)
    } finally {
      this.retrying.delete(jobId)
    }
  }

  private async saveConversation(jobId: string): Promise<void> {
    const job = this.requireJob(jobId)
    const path = await this.host.pickSaveFile('Save conversation', conversationFileName(job.title))
    if (!path) return
    const project = this.projects.get(job.projectId)
    await writeFile(path, conversationMarkdown(job, project?.name ?? '', this.jobs.transcript(jobId)), 'utf8')
  }

  /** The workspace a project is on, connecting to it if needed; null for this computer. */
  private async remoteOf(project: Project): Promise<Machine | null> {
    return project.hostId === null ? null : (await this.toolsOf(project)).machine
  }

  private async removeAttachments(job: Job): Promise<void> {
    const project = this.projects.get(job.projectId)
    if (project) await this.dropAttachments(job.id, project)
  }

  /** Never connects to another machine: one whose connection is gone keeps its copies. */
  private async dropAttachments(jobId: string, project: Project): Promise<void> {
    const remote = this.machines.connected(project.hostId) ? await this.remoteOf(project).catch(() => null) : null
    await this.attachments.remove(jobId, remote).catch(() => undefined)
  }

  private async setChoices(jobId: string, patch: Partial<ChatChoices>): Promise<Job> {
    const job = await this.manager.setChoices(jobId, patch)
    this.rememberChoices(job)
    return job
  }

  /**
   * After a turn, a job still titled by its first message or by Claude Code takes Claude Code's current title for the
   * session. The job is read again after the (slow) read, so a rename made meanwhile wins. Never connects to a
   * workspace: one whose connection is gone keeps the title.
   */
  private async refreshTitle(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    const project = job && this.projects.get(job.projectId)
    if (!job?.sessionId || !project || !takesClaudeTitle(job)) return
    if (project.hostId !== null && !this.machines.connected(project.hostId)) return
    const machine = project.hostId === null ? null : (await this.machines.tools(project.hostId)).machine
    const found = await this.titles.read(job, { cwd: job.worktree?.path ?? project.path, machine })
    const current = this.jobs.get(jobId)
    if (!found || !current || !takesClaudeTitle(current)) return
    if (found.title === current.title && found.source === current.titleSource) return
    this.host.emit({ type: 'job', job: this.jobs.update(jobId, { title: found.title, titleSource: found.source }) })
  }

  /** The user's title for a job; a local session gets it in Claude Code too (a failure there doesn't matter). */
  private async renameJob(jobId: string, title: string): Promise<Job> {
    const trimmed = title.trim()
    if (!trimmed) throw new Error("A job's title can't be empty")
    const job = this.requireJob(jobId)
    const updated = this.jobs.update(jobId, { title: trimmed, titleSource: 'user' })
    this.host.emit({ type: 'job', job: updated })
    const project = this.projects.get(job.projectId)
    if (job.sessionId && project && project.hostId === null) {
      void this.titles.rename(job.sessionId, trimmed, job.worktree?.path ?? project.path).catch(() => undefined)
    }
    return updated
  }

  /** The job's choices become the next new job's. */
  private rememberChoices(job: Job): void {
    this.chatChoices.set({ model: job.model, effort: job.effort, mode: job.mode ?? this.chatChoices.get().mode })
  }

  /**
   * Deletes the job and its worktree (never its branch); asks first when that would lose edits. On another machine that
   * can't be reached (stopped, deleted, offline) only the job goes: its worktree is left there untouched.
   */
  private async removeJob(jobId: string): Promise<void> {
    const job = this.requireJob(jobId)
    const project = this.projects.get(job.projectId)
    const tools =
      job.worktree && project
        ? await this.toolsOf(project).catch((error: unknown) => {
            if (project.hostId === null) throw error
            return null
          })
        : null
    if (job.worktree && project && tools) {
      const { worktrees } = tools
      const dirty = await worktrees.isDirty(job.worktree)
      if (dirty) {
        const sure = await this.host.confirm({
          message: `Delete "${job.title}"?`,
          detail: `Its worktree has changes that aren't committed. They will be lost. The branch ${job.worktree.branch} and its commits stay.`,
          confirmLabel: 'Delete with changes',
        })
        if (!sure) return
      }
      await this.manager.halt(jobId)
      await worktrees.remove(project.path, job.worktree, dirty)
    }
    this.manager.remove(jobId)
  }

  /** Clean worktrees go with the project; ones with uncommitted edits are left on disk. */
  private async removeProject(projectId: string): Promise<void> {
    const project = this.requireProject(projectId)
    // A repo of a workspace would come back on the next scan, so it's hidden instead, jobs and all.
    if (project.rootId) {
      // A hidden repo's jobs aren't listed, so a running one could wait on an approval nobody can see.
      const live = this.jobs.list().some((job) => job.projectId === projectId && isWorking(job.status))
      if (live) throw new Error(`A job in ${project.name} is still working. Stop it or let it finish, then hide the repo.`)
      this.projects.hide(projectId)
      this.emitProjects()
      return
    }
    const withWorktrees = this.jobs.list().filter((job) => job.projectId === projectId && job.worktree)
    // A machine that can't be reached keeps its worktrees, as if they had unsaved work.
    const tools = withWorktrees.length > 0 ? await this.toolsOf(project).catch(() => null) : null
    for (const job of withWorktrees) {
      if (!tools || !job.worktree) continue
      if (!(await tools.worktrees.isDirty(job.worktree).catch(() => true))) {
        await this.manager.halt(job.id)
        await tools.worktrees.remove(project.path, job.worktree, false).catch(() => undefined)
      }
    }
    this.manager.removeProject(projectId)
  }

  private async repoInfo(projectId: string): Promise<RepoInfo | null> {
    const project = this.requireProject(projectId)
    return (await this.toolsOf(project)).worktrees.repoInfo(project.path)
  }

  private async changes(jobId: string): Promise<FileChange[]> {
    const job = this.requireJob(jobId)
    if (!job.worktree) throw new Error('This job runs in the project folder, not its own worktree')
    return (await this.toolsOf(this.requireProject(job.projectId))).worktrees.changes(job.worktree)
  }

  /** The tools for the machine a project's folder is on; rejects when its workspace is stopped or unreachable. */
  private toolsOf(project: Project): Promise<MachineTools> {
    return this.machines.tools(project.hostId)
  }

  /** The folder files are shown from: a job's worktree, else its project's folder. */
  private async filesRoot(scope: CompareScope): Promise<{ tools: MachineTools; root: string }> {
    if (scope.kind === 'project') {
      const project = this.requireProject(scope.id)
      return { tools: await this.toolsOf(project), root: project.path }
    }
    const job = this.requireJob(scope.id)
    const project = this.requireProject(job.projectId)
    return { tools: await this.toolsOf(project), root: job.worktree?.root ?? project.path }
  }

  /** Where a comparison's files live and the commit their "before" side comes from. */
  private async compareBase(scope: CompareScope): Promise<{ tools: MachineTools; root: string; ref: string }> {
    if (scope.kind === 'project') {
      const project = this.requireProject(scope.id)
      const tools = await this.toolsOf(project)
      return { tools, ...(await tools.worktrees.projectBase(project.path)) }
    }
    const job = this.requireJob(scope.id)
    if (!job.worktree) throw new Error('This job works in the project folder, not on its own branch')
    const tools = await this.toolsOf(this.requireProject(job.projectId))
    return { tools, root: job.worktree.root, ref: job.worktree.baseRef }
  }

  private async compareRead(scope: CompareScope, path: string, oldPath: string | null): Promise<CompareSides> {
    const { tools, root, ref } = await this.compareBase(scope)
    const [before, after] = await Promise.all([
      tools.worktrees.original(root, ref, oldPath ?? path),
      tools.files.read(root, path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return { kind: 'missing' as const }
        throw error
      }),
    ])
    return { before, after }
  }

  private async saveIn(
    tools: MachineTools,
    root: string,
    path: string,
    text: string,
    baseMtimeMs: number,
  ): Promise<SaveResult> {
    try {
      return { ok: true, ...(await tools.files.write(root, path, text, baseMtimeMs)) }
    } catch (error) {
      // Errors lose their class over IPC, so a conflict is a result the editor can act on.
      if (error instanceof FileConflictError) return { ok: false, reason: 'conflict' }
      throw error
    }
  }

  /** A local job's folder opens in the file manager; another machine's opens in VS Code through its Coder or Remote - SSH extension. */
  private async openFolder(jobId: string): Promise<void> {
    const job = this.requireJob(jobId)
    const project = this.requireProject(job.projectId)
    const folder = job.worktree?.path ?? project.path
    if (project.hostId === null) return this.host.openFolder(folder)
    return this.host.openExternal(remoteOpenUrl(this.requireHost(project.hostId), folder))
  }

  private kubeList(hostId: string | null): Promise<KubeFolder[]> {
    return this.kube.list(hostId, hostId === null || this.machines.connected(hostId))
  }

  /** A workspace folder's subfolders, for picking one to add. */
  private async browse(hostId: string, path: string | null, showHidden: boolean): Promise<FolderListing> {
    const { machine } = await this.machines.tools(hostId)
    const dir = path ?? (await machine.homeDir())
    const folders = (await machine.readdir(dir))
      .filter((entry) => entry.kind === 'dir' && (showHidden || !entry.name.startsWith('.')))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
    const parent = machine.path.dirname(dir)
    return { path: dir, parent: parent === dir ? null : parent, folders }
  }

  private hostName(hostId: string): string {
    const host = this.hosts.get(hostId)
    return host ? nameOf(host) : 'the machine'
  }

  /** Adds or changes a server, only once Loom could sign in and work there. */
  private async connectServer(input: ServerInput): Promise<ServerResult> {
    const address = input.address.trim()
    const stored = input.hostId === undefined ? this.hosts.server(address) : this.requireHost(input.hostId)
    if (stored && stored.kind !== 'ssh') throw new Error(`${stored.label} is a Coder workspace.`)
    const other = this.hosts.server(address)
    if (other && other.id !== stored?.id) {
      return { ok: false, problem: { kind: 'failed', message: `${address} is already in Loom as ${other.label}.` } }
    }
    if (stored && stored.address !== address && this.machines.inUse(stored.id)) {
      const message = `A chat on ${stored.label} is still open. Loom closes it 10 minutes after its last answer.`
      return { ok: false, problem: { kind: 'failed', message } }
    }
    try {
      const { hostKey, secret } = await this.servers.check({ ...input, address }, stored)
      const label = input.label.trim() || stored?.label || (parseAddress(address)?.host ?? address)
      const host = this.hosts.saveServer({ address, label, identityFile: input.identityFile, hostKey }, stored?.id)
      this.servers.remember(host.id, secret)
      this.connectTriedAt.delete(host.id)
      this.remoteClaude.delete(host.id)
      // A connection jobs are using stays; the next one uses the new details.
      if (!this.machines.inUse(host.id)) this.machines.disconnect(host.id)
      void this.connectMachine(host.id)
      return { ok: true, host }
    } catch (error) {
      if (error instanceof ServerProblemError) return { ok: false, problem: error.problem }
      throw error
    }
  }

  private requireHost(hostId: string): Host {
    const host = this.hosts.get(hostId)
    if (!host) throw new Error('This machine is no longer in Loom.')
    return host
  }

  private requireJob(jobId: string): Job {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    return job
  }

  /**
   * Looks for new and deleted repos in every workspace, and tells the window when its lists changed. Scans
   * within 2 s of the last one, or while one runs (a slow network folder), are skipped unless `force`, since window
   * focus fires often.
   */
  async rescan(force = false): Promise<void> {
    const startedAt = this.now()
    const justScanned = this.lastScanAt !== null && startedAt - this.lastScanAt < RESCAN_INTERVAL_MS
    if (!force && (justScanned || this.scans > 0)) return
    this.lastScanAt = startedAt
    this.scans++
    try {
      await this.scanRoots()
    } finally {
      this.scans--
    }
  }

  private async scanRoots(): Promise<void> {
    // Focus rescans never connect to another machine, let alone start one: only already open connections are used.
    const roots = this.projects.roots().filter((root) => this.machines.connected(root.hostId))
    // A workspace connection lost meanwhile keeps the root's projects, like a missing folder; local errors surface.
    const failure = await this.syncRoots(roots)
    if (failure) throw failure.error
  }

  /** Scans the folders side by side, so a slow or failing one doesn't hold up the rest. Returns a local one's error. */
  private async syncRoots(roots: ProjectRoot[]): Promise<{ error: unknown } | null> {
    let changed = false
    let failure: { error: unknown } | null = null
    await mapLimit(roots, MAX_SCANS, async (root) => {
      try {
        if (await this.syncRoot(root)) changed = true
      } catch (error) {
        if (root.hostId === null) failure ??= { error }
      }
    })
    if (changed) this.emitProjects()
    return failure
  }

  /**
   * Connects to the machines your repos and workspaces are on, so they're ready without a click. Of Coder's, only one
   * it reports running is connected to (`MachineRegistry.tools` checks); a stopped one is never started.
   * `retryAll` (app start) also re-checks stopped ones; on window focus they're left until you press Start.
   */
  connectMachines(retryAll = false): Promise<void> {
    const hostIds = new Set<string>()
    for (const item of [...this.projects.list(), ...this.projects.roots()]) if (item.hostId) hostIds.add(item.hostId)
    const states = new Map(this.machines.states().map((state) => [state.hostId, state.connection]))
    const waiting = ['stopped', 'starting', 'connecting']
    const now = this.now()
    const recently = (hostId: string) => now - (this.connectTriedAt.get(hostId) ?? -Infinity) < RECONNECT_INTERVAL_MS
    const tries = [...hostIds]
      .filter((hostId) => !this.machines.connected(hostId))
      .filter((hostId) => retryAll || (!waiting.includes(states.get(hostId) ?? 'idle') && !recently(hostId)))
      .map((hostId) => {
        this.connectTriedAt.set(hostId, now)
        return this.connectMachine(hostId)
      })
    return Promise.all(tries).then(() => undefined)
  }

  /** Connects to one machine, then picks up repos added to its workspaces meanwhile. Failures show as its state. */
  private async connectMachine(hostId: string): Promise<void> {
    try {
      await this.machines.tools(hostId)
    } catch (error) {
      if (error instanceof ServerProblemError && error.needsYou) this.connectTriedAt.set(hostId, Infinity)
      return
    }
    await this.syncRoots(this.projects.roots().filter((root) => root.hostId === hostId))
  }

  private async syncRoot(root: ProjectRoot): Promise<boolean> {
    const { scanner } = await this.machines.tools(root.hostId)
    const repos = await scanner.listRepos(root.path)
    // A folder that isn't there (an unplugged drive) keeps its projects until it's back.
    // Unlinked while it was read: there's nothing to add its repos to.
    if (!repos || !this.projects.getRoot(root.id)) return false
    return this.projects.sync(root.id, repos, (projectId) => this.hasJobs(projectId))
  }

  private async linkRoot(target?: RemoteFolder): Promise<ProjectRoot | null> {
    const path = target ? await this.requireFolder(target) : await this.host.pickFolder('Add a workspace: the folder that holds your repos')
    if (!path) return null
    const root = this.projects.addRoot(path, target?.hostId ?? null)
    await this.syncRoot(root)
    this.emitProjects()
    return this.projects.getRoot(root.id)
  }

  private unlinkRoot(rootId: string): Promise<void> {
    this.projects.removeRoot(rootId, (projectId) => this.hasJobs(projectId))
    this.emitProjects()
    return Promise.resolve()
  }

  private hasJobs(projectId: string): boolean {
    return this.jobs.list().some((job) => job.projectId === projectId)
  }

  private projectLists(): ProjectLists {
    return { projects: this.projects.list(), roots: this.projects.roots(), general: this.projects.generalProjects() }
  }

  private emitProjects(): void {
    this.host.emit({ type: 'projects', lists: this.projectLists() })
  }

  /**
   * The standup's hidden project: its own empty folder on this computer, so it needs none of yours and its jobs stay
   * out of your repos' job lists and session folders. The `/scrum:daily` skill reads everything by absolute path.
   */
  private standupProject(): string {
    mkdirSync(this.standupFolder, { recursive: true })
    return this.projects.hiddenProject(this.standupFolder).id
  }

  /** A Claude Code session started outside Loom becomes a chat job: Claude Code's title, else its first prompt's line. */
  private async importSession(projectId: string, session: ExternalSession): Promise<Job> {
    const project = this.requireProject(projectId)
    const items = await this.externalSessions.transcript(project, session.sessionId)
    const title = session.title?.trim()
    return this.manager.adopt({
      projectId,
      sessionId: session.sessionId,
      title: title || session.firstPrompt.split('\n')[0]!.trim().slice(0, 80) || 'Claude Code chat',
      titleSource: title ? 'ai' : 'auto',
      items,
    })
  }

  private async addProject(target?: RemoteFolder): Promise<Project | null> {
    if (target) return this.projects.add(await this.requireFolder(target), target.hostId)
    const path = await this.host.pickFolder()
    return path ? this.projects.add(path) : null
  }

  /** Connects to the target's workspace and checks the folder is there. */
  private async requireFolder(target: RemoteFolder): Promise<string> {
    const { machine } = await this.machines.tools(target.hostId)
    if (!(await machine.stat(target.path))?.isDirectory) throw new Error(`${target.path} isn't a folder`)
    return target.path
  }

  private requireProject(projectId: string): Project {
    const project = this.projects.get(projectId)
    if (!project) throw new Error('Project not found')
    return project
  }
}

/** Only titles from the first message or from Claude Code are replaced by Claude Code's. */
function takesClaudeTitle(job: Job): boolean {
  return job.titleSource === 'auto' || job.titleSource === 'ai'
}

function canSpawn(machine: Machine): machine is ProcessMachine {
  return typeof (machine as Partial<ProcessMachine>).spawn === 'function'
}

/** The VS Code link that opens `folder` on another machine, through the Coder or the Remote - SSH extension. */
export function remoteOpenUrl(host: Host, folder: string): string {
  if (host.kind === 'ssh') return `vscode://vscode-remote/ssh-remote+${encodeURIComponent(host.address)}${folder.split('/').map(encodeURIComponent).join('/')}`
  const slash = host.address.indexOf('/')
  const params = [
    `owner=${encodeURIComponent(host.address.slice(0, slash))}`,
    `workspace=${encodeURIComponent(host.address.slice(slash + 1))}`,
    `folder=${encodeURIComponent(folder)}`,
  ]
  if (host.agent) params.push(`agent=${encodeURIComponent(host.agent)}`)
  return `vscode://coder.coder-remote/open?${params.join('&')}`
}

/** The text of the latest assistant message in a transcript. */
export function lastReply(entries: TranscriptEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const item = entries[index]!.item
    if (item.kind === 'assistant' && item.text.trim()) return item.text
  }
  return null
}

/** Secrets kept for this run only, when no encrypted store is given (tests). */
function memorySecrets(): SecretValues {
  const values = new Map<string, unknown>()
  return {
    get: <T>(key: string) => values.get(key) as T | undefined,
    set: (key, value) => void values.set(key, value),
    delete: (...keys) => keys.forEach((key) => values.delete(key)),
  }
}
