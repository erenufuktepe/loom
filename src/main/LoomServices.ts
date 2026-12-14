import { homedir } from 'node:os'
import type {
  CompareScope,
  CompareSides,
  ApprovalMode,
  FileChange,
  Job,
  LoomEvent,
  NewJobInput,
  Project,
  ProjectLists,
  ProjectRoot,
  RepoInfo,
  SaveResult,
} from '@shared/models'
import { AgentSession, type QueryFn } from './agent/AgentSession'
import { ClaudeProbe } from './agent/ClaudeProbe'
import { PermissionBroker } from './agent/PermissionBroker'
import type { LoomDatabase } from './db/LoomDatabase'
import { FileConflictError, FileService } from './files/FileService'
import { Git } from './git/Git'
import { LocalMachine } from './machines/LocalMachine'
import type { WorktreeManager } from './git/WorktreeManager'
import { GitHubService } from './github/GitHubService'
import type { Handlers } from './ipc/registerHandlers'
import type { ToolCaller } from './jira/AtlassianMcpClient'
import { JiraService, type JiraAuth } from './jira/JiraService'
import { JobManager } from './jobs/JobManager'
import { JobStore } from './jobs/JobStore'
import { ProjectStore } from './projects/ProjectStore'
import { RepoScanner } from './projects/RepoScanner'
import { ApprovalModeSetting } from './settings/ApprovalModeSetting'
import { SettingsStore } from './settings/SettingsStore'

const RESCAN_INTERVAL_MS = 2000

const isWorking = (status: Job['status']) => status === 'running' || status === 'needs-approval' || status === 'queued'

export interface ServiceHost {
  emit(event: LoomEvent): void
  pickFolder(title?: string): Promise<string | null>
  notify(title: string, body: string): void
  openFolder(path: string): Promise<void>
  /** Asks a yes/no question in a native dialog. */
  confirm(question: { message: string; detail: string; confirmLabel: string }): Promise<boolean>
}

export interface LoomServicesOptions {
  database: LoomDatabase
  queryFn: QueryFn
  host: ServiceHost
  atlassian: { mcp: ToolCaller; auth: JiraAuth }
  worktrees: WorktreeManager
  github?: GitHubService
  scanner?: RepoScanner
  now?: () => number
  files?: FileService
  claudeExecutable?: string
}

/** Builds the main-process object graph and exposes it as IPC handlers. */
export class LoomServices {
  readonly projects: ProjectStore
  readonly jobs: JobStore
  readonly broker: PermissionBroker
  readonly manager: JobManager
  readonly probe: ClaudeProbe
  readonly settings: SettingsStore
  readonly approvalMode: ApprovalModeSetting
  readonly jira: JiraService
  readonly worktrees: WorktreeManager
  readonly github: GitHubService
  readonly files: FileService
  private readonly host: ServiceHost
  private readonly scanner: RepoScanner
  private readonly now: () => number
  private lastScanAt: number | null = null

  constructor(options: LoomServicesOptions) {
    const { database, queryFn, host, atlassian, worktrees, github, files, claudeExecutable } = options
    this.host = host
    const machine = new LocalMachine()
    this.scanner = options.scanner ?? new RepoScanner(machine)
    this.now = options.now ?? Date.now
    this.files = files ?? new FileService(machine, new Git(machine))
    this.github = github ?? new GitHubService()
    this.worktrees = worktrees
    this.settings = new SettingsStore(database)
    this.approvalMode = new ApprovalModeSetting(this.settings)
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
        host.notify('Approval needed', `${request.toolName} is waiting for you`)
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
      approvalMode: () => this.approvalMode.get(),
      emit: (event) => host.emit(event),
      createSession: (config, onEvent) => new AgentSession(config, onEvent, queryFn),
      onTurnEnd: (job) => host.notify(job.title, job.status === 'failed' ? 'Job failed' : 'Job finished'),
    })
  }

  handlers(): Handlers {
    return {
      'auth.check': () => this.probe.auth(homedir()),
      'projects.list': () => Promise.resolve(this.projectLists()),
      'projects.add': () => this.addProject(),
      'projects.remove': (projectId) => this.removeProject(projectId),
      'projects.linkRoot': () => this.linkRoot(),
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
      'projects.changes': (projectId) => this.worktrees.projectChanges(this.requireProject(projectId).path),
      'skills.list': (projectId) => this.probe.skills(this.requireProject(projectId).path),
      'jobs.list': () => Promise.resolve(this.jobs.list()),
      'jobs.create': (input) => this.createJob(input),
      'jobs.send': (jobId, text) => Promise.resolve(this.manager.send(jobId, text)),
      'jobs.stop': (jobId) => this.manager.stop(jobId),
      'jobs.remove': (jobId) => this.removeJob(jobId),
      'jobs.transcript': (jobId) => Promise.resolve(this.jobs.transcript(jobId)),
      'jobs.changes': (jobId) => this.changes(jobId),
      'jobs.openFolder': (jobId) => this.openFolder(jobId),
      'files.list': (scope) => this.files.list(this.filesRoot(scope)),
      'files.read': (scope, path) => this.files.read(this.filesRoot(scope), path),
      'files.write': (scope, path, text, baseMtimeMs) => this.saveIn(this.filesRoot(scope), path, text, baseMtimeMs),
      'compare.read': (scope, path, oldPath) => this.compareRead(scope, path, oldPath),
      'compare.save': async (scope, path, text, baseMtimeMs) =>
        this.saveIn((await this.compareBase(scope)).root, path, text, baseMtimeMs),
      'permissions.pending': () => Promise.resolve(this.broker.pendingRequests()),
      'permissions.respond': (requestId, decision) => Promise.resolve(this.broker.respond(requestId, decision)),
      'settings.approvalMode': () => Promise.resolve(this.approvalMode.get()),
      'settings.setApprovalMode': (mode) => this.setApprovalMode(mode),
      'github.pullRequests': () => this.github.pullRequests(),
      'jira.status': () => Promise.resolve(this.jira.status()),
      'jira.connect': () => this.jira.connect(),
      'jira.cancelConnect': () => this.jira.cancelConnect(),
      'jira.selectSite': (siteId) => Promise.resolve(this.jira.selectSite(siteId)),
      'jira.disconnect': () => this.jira.disconnect(),
      'jira.cards': (refresh) => this.jira.cards(refresh),
    }
  }

  shutdown(): void {
    this.manager.shutdown()
    void this.jira.disconnectQuietly()
  }

  private async createJob(input: NewJobInput): Promise<Job> {
    this.manager.validate(input)
    const project = this.requireProject(input.projectId)
    const worktree = input.branch?.trim() ? await this.worktrees.create(project.path, input.branch) : null
    let job: Job
    try {
      job = this.manager.create(input, worktree)
    } catch (error) {
      if (worktree) await this.worktrees.remove(project.path, worktree, true).catch(() => undefined)
      throw error
    }
    if (job.jiraKey) this.jira.rememberFolder(job.jiraKey, job.projectId)
    return job
  }

  /** Deletes the job and its worktree (never its branch); asks first when that would lose edits. */
  private async removeJob(jobId: string): Promise<void> {
    const job = this.requireJob(jobId)
    const project = this.projects.get(job.projectId)
    if (job.worktree && project) {
      const dirty = await this.worktrees.isDirty(job.worktree)
      if (dirty) {
        const sure = await this.host.confirm({
          message: `Delete "${job.title}"?`,
          detail: `Its worktree has changes that aren't committed. They will be lost. The branch ${job.worktree.branch} and its commits stay.`,
          confirmLabel: 'Delete with changes',
        })
        if (!sure) return
      }
      await this.worktrees.remove(project.path, job.worktree, dirty)
    }
    this.manager.remove(jobId)
  }

  /** Clean worktrees go with the project; ones with uncommitted edits are left on disk. */
  private async removeProject(projectId: string): Promise<void> {
    const project = this.requireProject(projectId)
    // A repo of a linked folder would come back on the next scan, so it's hidden instead, jobs and all.
    if (project.rootId) {
      // A hidden repo's jobs aren't listed, so a running one could wait on an approval nobody can see.
      const live = this.jobs.list().some((job) => job.projectId === projectId && isWorking(job.status))
      if (live) throw new Error(`A job in ${project.name} is still working. Stop it or let it finish, then hide the repo.`)
      this.projects.hide(projectId)
      this.emitProjects()
      return
    }
    for (const job of this.jobs.list()) {
      if (job.projectId !== projectId || !job.worktree) continue
      if (!(await this.worktrees.isDirty(job.worktree).catch(() => true))) {
        await this.worktrees.remove(project.path, job.worktree, false).catch(() => undefined)
      }
    }
    this.manager.removeProject(projectId)
  }

  private async setApprovalMode(mode: ApprovalMode): Promise<void> {
    this.approvalMode.set(mode)
    await this.manager.setApprovalMode(mode)
  }

  private async repoInfo(projectId: string): Promise<RepoInfo | null> {
    return this.worktrees.repoInfo(this.requireProject(projectId).path)
  }

  private async changes(jobId: string): Promise<FileChange[]> {
    const { worktree } = this.requireJob(jobId)
    if (!worktree) throw new Error('This job runs in the project folder, not its own worktree')
    return this.worktrees.changes(worktree)
  }

  /** The folder files are shown from: a job's worktree, else its project's folder. */
  private filesRoot(scope: CompareScope): string {
    if (scope.kind === 'project') return this.requireProject(scope.id).path
    const job = this.requireJob(scope.id)
    return job.worktree?.root ?? this.requireProject(job.projectId).path
  }

  /** Where a comparison's files live and the commit their "before" side comes from. */
  private async compareBase(scope: CompareScope): Promise<{ root: string; ref: string }> {
    if (scope.kind === 'project') return this.worktrees.projectBase(this.requireProject(scope.id).path)
    const { worktree } = this.requireJob(scope.id)
    if (!worktree) throw new Error('This job works in the project folder, not on its own branch')
    return { root: worktree.root, ref: worktree.baseRef }
  }

  private async compareRead(scope: CompareScope, path: string, oldPath: string | null): Promise<CompareSides> {
    const { root, ref } = await this.compareBase(scope)
    const [before, after] = await Promise.all([
      this.worktrees.original(root, ref, oldPath ?? path),
      this.files.read(root, path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return { kind: 'missing' as const }
        throw error
      }),
    ])
    return { before, after }
  }

  private async saveIn(root: string, path: string, text: string, baseMtimeMs: number): Promise<SaveResult> {
    try {
      return { ok: true, ...(await this.files.write(root, path, text, baseMtimeMs)) }
    } catch (error) {
      // Errors lose their class over IPC, so a conflict is a result the editor can act on.
      if (error instanceof FileConflictError) return { ok: false, reason: 'conflict' }
      throw error
    }
  }

  private async openFolder(jobId: string): Promise<void> {
    const job = this.requireJob(jobId)
    return this.host.openFolder(job.worktree?.path ?? this.requireProject(job.projectId).path)
  }

  private requireJob(jobId: string): Job {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    return job
  }

  /**
   * Looks for new and deleted repos in every linked folder, and tells the window when its lists changed. Scans
   * within 2 s of the last one are skipped unless `force`, since window focus fires often.
   */
  async rescan(force = false): Promise<void> {
    const startedAt = this.now()
    if (!force && this.lastScanAt !== null && startedAt - this.lastScanAt < RESCAN_INTERVAL_MS) return
    this.lastScanAt = startedAt
    let changed = false
    for (const root of this.projects.roots()) {
      if (await this.syncRoot(root)) changed = true
    }
    if (changed) this.emitProjects()
  }

  private async syncRoot(root: ProjectRoot): Promise<boolean> {
    const repos = await this.scanner.listRepos(root.path)
    // A folder that isn't there (an unplugged drive) keeps its projects until it's back.
    if (!repos) return false
    return this.projects.sync(root.id, repos, (projectId) => this.hasJobs(projectId))
  }

  private async linkRoot(): Promise<ProjectRoot | null> {
    const path = await this.host.pickFolder('Link a folder of repos')
    if (!path) return null
    const root = this.projects.addRoot(path)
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
    return { projects: this.projects.list(), roots: this.projects.roots() }
  }

  private emitProjects(): void {
    this.host.emit({ type: 'projects', lists: this.projectLists() })
  }

  private async addProject(): Promise<Project | null> {
    const path = await this.host.pickFolder()
    return path ? this.projects.add(path) : null
  }

  private requireProject(projectId: string): Project {
    const project = this.projects.get(projectId)
    if (!project) throw new Error('Project not found')
    return project
  }
}
