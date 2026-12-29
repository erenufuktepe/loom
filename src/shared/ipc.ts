import type { AttachmentInput } from './attachments'
import type {
  AuthState,
  ChatChoices,
  ChatMatch,
  CoderStatus,
  CoderWorkspace,
  CompareScope,
  CompareSides,
  ExternalSession,
  FileChange,
  FileContent,
  FileList,
  FolderListing,
  GitHubPullRequests,
  Host,
  HostState,
  JiraCard,
  JiraStatus,
  Job,
  KerberosStatus,
  KubeFolder,
  KubeSaveInput,
  LoomEvent,
  ModelOption,
  NewJobInput,
  PermissionDecision,
  PermissionRequest,
  Project,
  ProjectLists,
  ProjectRoot,
  RemoteFolder,
  ServerInput,
  ServerResult,
  RepoInfo,
  SaveResult,
  SkillInfo,
  TranscriptEntry,
} from './models'

export interface LoomApi {
  auth: {
    /** On this computer, or with a host id on that machine. */
    check(hostId?: string | null): Promise<AuthState>
  }
  projects: {
    list(): Promise<ProjectLists>
    /** Adds a folder on another machine, or, with no target, one picked on this computer. */
    add(target?: RemoteFolder): Promise<Project | null>
    /** Deletes a project added on its own; hides a repo of a workspace. */
    remove(projectId: string): Promise<void>
    /** Picks a folder and makes each git repo directly inside it a project. */
    linkRoot(target?: RemoteFolder): Promise<ProjectRoot | null>
    unlinkRoot(rootId: string): Promise<void>
    /** Looks for new or deleted repos in every workspace now. */
    rescan(): Promise<void>
    showHidden(rootId: string): Promise<void>
    /** Null when the folder isn't in a git repository. */
    repo(projectId: string): Promise<RepoInfo | null>
    /** What isn't committed yet in the project's repository, against HEAD. */
    changes(projectId: string): Promise<FileChange[]>
  }
  skills: {
    list(projectId: string): Promise<SkillInfo[]>
  }
  models: {
    /** The models Claude Code offers on the project's machine, with each one's effort levels. */
    list(projectId: string): Promise<ModelOption[]>
  }
  kerberos: {
    /** `readTicket` false: no klist (and no connection is needed on another machine not connected yet). */
    status(hostId: string | null, readTicket?: boolean): Promise<KerberosStatus>
    /** Stores the principal and the password (encrypted) once kinit accepts them. */
    setup(hostId: string | null, principal: string, password: string): Promise<KerberosStatus>
    /** kinit again with what's stored. */
    renew(hostId: string | null): Promise<KerberosStatus>
    forget(hostId: string | null): Promise<void>
  }
  kube: {
    /** The kubeconfigs in a machine's watched folders; a machine not connected lists only the folders. */
    list(hostId: string | null): Promise<KubeFolder[]>
    /** Watches a folder: `path` on another machine; null on this computer asks in a dialog. */
    addFolder(hostId: string | null, path: string | null): Promise<KubeFolder[]>
    removeFolder(hostId: string | null, path: string): Promise<KubeFolder[]>
    /** Writes a kubeconfig into a watched folder (readable by you only); replace and merge keep a `.bak`. */
    save(hostId: string | null, input: KubeSaveInput): Promise<KubeFolder[]>
    /** A kubeconfig file from this computer, picked in a dialog; null when cancelled. */
    localFile(): Promise<{ name: string; text: string } | null>
  }
  coder: {
    /** Whether the Coder CLI is installed and logged in. */
    status(): Promise<CoderStatus>
    workspaces(): Promise<CoderWorkspace[]>
  }
  hosts: {
    list(): Promise<{ hosts: Host[]; states: HostState[] }>
    /** Adding a Coder workspace already in Loom returns it. */
    add(input: { address: string; agent: string | null }): Promise<Host>
    /** Connects to a server over SSH, and adds or changes it once that works. */
    connect(input: ServerInput): Promise<ServerResult>
    /** The servers named in ~/.ssh/config. */
    configured(): Promise<string[]>
    /** A private key file picked in a dialog on this computer: its path, null when cancelled. */
    pickKeyFile(): Promise<string | null>
    /** Connects again to a machine that couldn't be reached; how it went comes as its state. */
    reconnect(hostId: string): Promise<void>
    /** Refused while projects or workspaces still live on it; closes its connection and forgets its password. */
    remove(hostId: string): Promise<void>
    /** Starts a stopped Coder workspace and waits until it runs. */
    start(hostId: string): Promise<void>
    /** The folders in `path` (null = the home folder there), sorted, without dot folders. */
    browse(hostId: string, path: string | null, showHidden?: boolean): Promise<FolderListing>
  }
  jobs: {
    list(): Promise<Job[]>
    create(input: NewJobInput): Promise<Job>
    /** `attachments`: files sent along; with some, the text may be empty. */
    send(jobId: string, text: string, attachments?: AttachmentInput[]): Promise<void>
    /** An image sent in the job's conversation, as a data URL; null when it's gone. */
    image(jobId: string, attachmentId: string): Promise<string | null>
    /** Sends the job's last message again, with its files; does nothing while the job works. */
    retry(jobId: string): Promise<void>
    stop(jobId: string): Promise<void>
    remove(jobId: string): Promise<void>
    /** Changes the job's model, effort or mode, in its open session too, and keeps them as the last choices. */
    setChoices(jobId: string, patch: Partial<ChatChoices>): Promise<Job>
    /** Gives the job the user's own title (trimmed, never empty), which Claude Code's titles no longer replace. */
    rename(jobId: string, title: string): Promise<Job>
    /** You looked at how its last turn ended: clears `unread`. */
    markRead(jobId: string): Promise<void>
    transcript(jobId: string): Promise<TranscriptEntry[]>
    /** Jobs in which you or Claude said every word of `query` (the last may be unfinished), newest first, at most 100. */
    search(query: string, projectId: string | null): Promise<ChatMatch[]>
    changes(jobId: string): Promise<FileChange[]>
    openFolder(jobId: string): Promise<void>
    /** Asks where to save the conversation as a Markdown file; does nothing when cancelled. */
    saveConversation(jobId: string): Promise<void>
  }
  compare: {
    /** A changed file before and after; `oldPath` is where a renamed file used to be. */
    read(scope: CompareScope, path: string, oldPath: string | null): Promise<CompareSides>
    /** Saves the "after" side, only if the file still has `baseMtimeMs`. */
    save(scope: CompareScope, path: string, text: string, baseMtimeMs: number): Promise<SaveResult>
  }
  files: {
    /** A job's files (its worktree, or the project folder for a job without one), or a project's folder. */
    list(scope: CompareScope): Promise<FileList>
    read(scope: CompareScope, path: string): Promise<FileContent>
    /** Saves only if the file still has `baseMtimeMs`; otherwise reports a conflict and writes nothing. */
    write(scope: CompareScope, path: string, text: string, baseMtimeMs: number): Promise<SaveResult>
  }
  permissions: {
    pending(): Promise<PermissionRequest[]>
    respond(requestId: string, decision: PermissionDecision): Promise<void>
  }
  settings: {
    /** The choices a new job starts with: those of the last job created or changed. */
    chatChoices(): Promise<ChatChoices>
  }
  github: {
    /** Your open PRs and the open ones you review, through the gh CLI's login. */
    pullRequests(): Promise<GitHubPullRequests>
  }
  sessions: {
    /** Claude Code sessions of a repo that Loom didn't start (terminal, IDE), newest first; on its machine. */
    list(projectId: string): Promise<ExternalSession[]>
    /** Brings one in as a chat job holding its conversation; the next message continues that session. */
    import(projectId: string, session: ExternalSession): Promise<Job>
  }
  standup: {
    /** Loom's hidden project on this computer that standup jobs run in (an empty folder of its own); its id. */
    project(): Promise<string>
  }
  general: {
    /** The hidden project a general chat runs in: workspace `rootId`'s top, or with null Loom's own folder; its id. */
    project(rootId: string | null): Promise<string>
  }
  jira: {
    status(): Promise<JiraStatus>
    connect(): Promise<JiraStatus>
    cancelConnect(): Promise<void>
    selectSite(siteId: string): Promise<JiraStatus>
    disconnect(): Promise<JiraStatus>
    cards(refresh: boolean): Promise<JiraCard[]>
    /** Takes the card's first workflow step into the In Progress category. */
    moveToInProgress(key: string): Promise<void>
    /** Takes the card's workflow step into status `status` (a board column). */
    moveTo(key: string, status: string): Promise<void>
  }
  onEvent(listener: (event: LoomEvent) => void): () => void
}

export const EVENT_CHANNEL = 'loom:event'

/** Every invokable method as "namespace.method", e.g. "jobs.create". */
export type InvokeChannel = {
  [N in Exclude<keyof LoomApi, 'onEvent'>]: `${N}.${Extract<keyof LoomApi[N], string>}`
}[Exclude<keyof LoomApi, 'onEvent'>]

export const INVOKE_CHANNELS: readonly InvokeChannel[] = [
  'auth.check',
  'projects.list',
  'projects.add',
  'projects.remove',
  'projects.linkRoot',
  'projects.unlinkRoot',
  'projects.rescan',
  'projects.showHidden',
  'projects.repo',
  'projects.changes',
  'skills.list',
  'models.list',
  'kerberos.status',
  'kerberos.setup',
  'kerberos.renew',
  'kerberos.forget',
  'kube.list',
  'kube.addFolder',
  'kube.removeFolder',
  'kube.save',
  'kube.localFile',
  'coder.status',
  'coder.workspaces',
  'hosts.list',
  'hosts.add',
  'hosts.connect',
  'hosts.configured',
  'hosts.pickKeyFile',
  'hosts.reconnect',
  'hosts.remove',
  'hosts.start',
  'hosts.browse',
  'jobs.list',
  'jobs.create',
  'jobs.send',
  'jobs.image',
  'jobs.retry',
  'jobs.stop',
  'jobs.remove',
  'jobs.setChoices',
  'jobs.rename',
  'jobs.markRead',
  'jobs.transcript',
  'jobs.search',
  'jobs.changes',
  'jobs.openFolder',
  'jobs.saveConversation',
  'compare.read',
  'compare.save',
  'files.list',
  'files.read',
  'files.write',
  'permissions.pending',
  'permissions.respond',
  'settings.chatChoices',
  'github.pullRequests',
  'standup.project',
  'general.project',
  'sessions.list',
  'sessions.import',
  'jira.status',
  'jira.connect',
  'jira.cancelConnect',
  'jira.selectSite',
  'jira.disconnect',
  'jira.cards',
  'jira.moveToInProgress',
  'jira.moveTo',
]
