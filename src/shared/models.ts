import type { Attachment, AttachmentInput } from './attachments'

export type JobStatus = 'idle' | 'queued' | 'running' | 'needs-approval' | 'failed'
export type JobKind = 'chat' | 'skill'

/**
 * Where a job's title came from: the first line of its first message (`auto`), Claude Code's own title for the session
 * (`ai`), the user (`user`: renamed, typed in the New job form or set with /rename) or its Jira card (`jira`). Only
 * `auto` and `ai` titles are replaced by Claude Code's.
 */
export type TitleSource = 'auto' | 'ai' | 'user' | 'jira'

export const TITLE_SOURCES: readonly TitleSource[] = ['auto', 'ai', 'user', 'jira']

export function isTitleSource(value: unknown): value is TitleSource {
  return TITLE_SOURCES.includes(value as TitleSource)
}

/** How a job's last turn ended. */
export type TurnOutcome = 'done' | 'stopped' | 'failed'

export type ActivityPhase = 'thinking' | 'writing' | 'tool'

/** What a running job is doing right now. Live only: not stored. */
export interface JobActivity {
  phase: ActivityPhase
  tool?: { name: string; summary: string }
  since: number
}

export interface Project {
  id: string
  name: string
  path: string
  createdAt: number
  /** The workspace this repo was found in; null for a project added on its own. */
  rootId: string | null
  /** The machine the folder is on; null for this computer. */
  hostId: string | null
}

/** A workspace: a folder whose git repos are all projects, rescanned at startup and on window focus. */
export interface ProjectRoot {
  id: string
  name: string
  path: string
  /** Repos you removed from the list; they stay hidden through rescans. */
  hiddenCount: number
  hostId: string | null
}

/** Another machine that projects and workspaces can live on: a Coder workspace, or a server of yours over SSH. */
export interface Host {
  id: string
  kind: 'coder' | 'ssh'
  /** Coder: `owner/name`. SSH: `name`, `user@name` or `user@name:port`, where a name can be one from ~/.ssh/config. */
  address: string
  /** Coder only: the agent to reach it through. */
  agent: string | null
  label: string
  /** SSH only: the private key file to use; null for the usual ones. */
  identityFile?: string | null
  /** SSH only: the server key you trusted in Loom (type and fingerprint); null when known_hosts has it. */
  hostKey?: string | null
}

/** A server to connect to. `password` and `passphrase` are stored encrypted once they work. */
export interface ServerInput {
  /** Changes this server instead of adding one. */
  hostId?: string
  address: string
  /** Empty: the server's name. */
  label: string
  identityFile: string | null
  password?: string
  /** Opens the key file. */
  passphrase?: string
  /** The server key you just said yes to, as `unknown-key` or `changed-key` gave it. */
  trust?: string
}

/** Why a server wasn't connected to, and what it takes. A result, since errors lose their fields over IPC. */
export type ServerProblem =
  /** Never connected to before: is this its key? */
  | { kind: 'unknown-key'; fingerprint: string; message: string }
  /** It shows another key than the one trusted in Loom. */
  | { kind: 'changed-key'; fingerprint: string; message: string }
  /** `password`: it takes one. `keyFile`: this key could work, but needs its passphrase. */
  | { kind: 'sign-in'; user: string; password: boolean; keyFile: string | null; message: string }
  | { kind: 'failed'; message: string }

export type ServerResult = { ok: true; host: Host } | { ok: false; problem: ServerProblem }

export type CoderStatus =
  | { state: 'ready'; url: string; username: string }
  | { state: 'missing' }
  | { state: 'logged-out' }
  | { state: 'unreachable'; message: string }

export interface CoderWorkspace {
  /** `owner/name` */
  workspace: string
  status: 'running' | 'stopped' | 'starting' | 'stopping' | 'failed' | 'other'
  agents: string[]
}

export type HostConnection = 'idle' | 'connecting' | 'connected' | 'stopped' | 'starting' | 'unreachable'

/** A folder on another machine, for adding a project or a workspace there. */
export interface RemoteFolder {
  hostId: string
  path: string
}

/** One folder's subfolders, for picking a folder on another machine; `parent` is null at the root. */
export interface FolderListing {
  path: string
  parent: string | null
  folders: string[]
}

/** Kerberos on one machine: who kinit signs in as, whether a password is stored, and the current ticket. */
export interface KerberosStatus {
  /** Null until set up. */
  principal: string | null
  hasPassword: boolean
  /** When Loom last got a ticket (ms). */
  renewedAt: number | null
  /** The machine's ticket now, from klist; null when not read (a machine Loom isn't connected to). */
  ticket: KerberosTicket | null
}

/** One context of a kubeconfig, without any credential: what it points at and how it signs in. */
export interface KubeContext {
  name: string
  cluster: string | null
  /** The cluster's API server URL. */
  server: string | null
  namespace: string | null
  user: string | null
  /** How the user signs in: `token`, `certificate`, `exec: <command>`, `provider: <name>`, `basic` or `none`. */
  auth: string
}

/** A kubeconfig file in one of the folders Loom watches. */
export interface KubeFile {
  name: string
  path: string
  mtimeMs: number
  currentContext: string | null
  contexts: KubeContext[]
  /** Set when the file looks like a kubeconfig but can't be read as one. */
  error: string | null
}

/** A folder Loom lists kubeconfigs from. `files` is null when it wasn't read (a machine that isn't connected). */
export interface KubeFolder {
  path: string
  files: KubeFile[] | null
  error: string | null
}

/** How a save treats the file: `new` refuses to overwrite, `replace` and `merge` keep the old file as `.bak`. */
export type KubeSaveMode = 'new' | 'replace' | 'merge'

export interface KubeSaveInput {
  folder: string
  name: string
  text: string
  mode: KubeSaveMode
}

/** A machine's Kerberos ticket-granting ticket, wherever it came from (Loom's Renew or your own kinit). */
export interface KerberosTicket {
  /** `unknown`: klist can't be read here (Windows' own klist.exe lists logon tickets, not kinit's). */
  state: 'valid' | 'expired' | 'none' | 'unknown'
  /** Who the ticket cache belongs to, as klist says. */
  principal: string | null
  /** When the ticket ends (ms), when klist's time could be read. */
  expiresAt: number | null
}

/** Where Loom's connection to a machine stands; `message` says why for `stopped` and `unreachable`. */
export interface HostState {
  hostId: string
  connection: HostConnection
  message: string | null
}

export interface ProjectLists {
  projects: Project[]
  roots: ProjectRoot[]
  /** Hidden projects general chats run in (a workspace's top, or Loom's own folder); their jobs still show. */
  general: Project[]
}

export interface Job {
  id: string
  projectId: string
  title: string
  titleSource: TitleSource
  kind: JobKind
  skill: string | null
  jiraKey: string | null
  worktree: Worktree | null
  sessionId: string | null
  status: JobStatus
  costUsd: number
  /** When the current or last turn started; null before the first one. */
  turnStartedAt: number | null
  lastOutcome: TurnOutcome | null
  /** Its last turn finished or failed and you haven't opened it since. */
  unread: boolean
  /** Null: Claude Code's own default model. */
  model: string | null
  /** Null: the model's default effort. */
  effort: EffortLevel | null
  /** Null on jobs from before choices were stored: they run in the last chosen mode. */
  mode: ApprovalMode | null
  createdAt: number
  updatedAt: number
}

/** A job's own checkout: `root` is the worktree, `path` the project folder inside it. */
export interface Worktree {
  root: string
  path: string
  branch: string
  /** The commit the branch started from; changes are shown against it. */
  baseRef: string
}

export interface RepoInfo {
  /** Null when HEAD is detached. */
  branch: string | null
  /** Files with uncommitted changes, untracked ones included. */
  changed: number
}

export interface FileChange {
  path: string
  oldPath: string | null
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  additions: number
  deletions: number
  binary: boolean
  patch: string
  truncated: boolean
}

/** A job found by what was said in it. */
export interface ChatMatch {
  jobId: string
  /** The part of the best message around the words found, on one line. */
  snippet: string
  /** Where those words are in `snippet`: start and end (exclusive), in order. */
  matches: [number, number][]
  /** Which of the conversation's messages with text it is, counted from 1. */
  message: number
}

export type TranscriptItem =
  | { kind: 'user'; text: string; attachments?: Attachment[] }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool-use'; id: string; name: string; input: unknown }
  | { kind: 'tool-result'; toolUseId: string; text: string; isError: boolean }
  | { kind: 'result'; costUsd: number; durationMs: number; isError: boolean }
  | { kind: 'error'; message: string }
  /** A tool call made by a subagent; `parentId` is the Agent call that started it. */
  | { kind: 'agent-step'; parentId: string; name: string; summary: string }
  /** A subagent settled, from Claude Code's task notice. */
  | { kind: 'agent-end'; parentId: string; status: AgentEndStatus; toolUses: number | null; durationMs: number | null }

export type AgentEndStatus = 'completed' | 'failed' | 'stopped'

/** A Claude Code session in a repo that Loom didn't start (terminal, IDE), offered to bring into Loom. */
export interface ExternalSession {
  sessionId: string
  /** The /rename title, else Claude Code's AI title. */
  title: string | null
  firstPrompt: string
  branch: string | null
  lastActiveAt: number
}

export interface TranscriptEntry {
  seq: number
  item: TranscriptItem
}

export interface PermissionRequest {
  id: string
  jobId: string
  toolName: string
  input: Record<string, unknown>
  title?: string
  description?: string
  /** The tool call it's about, as in the transcript; none for Loom's own questions. */
  toolUseId?: string
}

export type PermissionDecision = 'allow' | 'allow-session' | 'deny'

/** Claude Code permission modes a job can run in; bypassPermissions and dontAsk are left out on purpose. */
export type ApprovalMode = 'auto' | 'acceptEdits' | 'default' | 'plan'

export const APPROVAL_MODES: readonly { mode: ApprovalMode; label: string; hint: string }[] = [
  { mode: 'auto', label: 'Auto', hint: 'A classifier approves safe actions and asks you only when unsure' },
  { mode: 'acceptEdits', label: 'Accept edits', hint: 'File edits go through; everything else asks you' },
  { mode: 'default', label: 'Ask me', hint: 'Ask before every risky action' },
  { mode: 'plan', label: 'Plan', hint: 'Claude plans and proposes changes without making them' },
]

export const isApprovalMode = (value: unknown): value is ApprovalMode =>
  APPROVAL_MODES.some((entry) => entry.mode === value)

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const isEffortLevel = (value: unknown): value is EffortLevel => EFFORT_LEVELS.includes(value as EffortLevel)

/** What a job starts with before any choice is made: Opus at medium effort, in auto mode. */
export const STARTING_MODEL = 'opus'
export const STARTING_EFFORT: EffortLevel = 'medium'
export const STARTING_CHOICES: ChatChoices = { model: STARTING_MODEL, effort: STARTING_EFFORT, mode: 'auto' }

/** What a conversation runs with. Null model or effort: Claude Code's own default. */
export interface ChatChoices {
  model: string | null
  effort: EffortLevel | null
  mode: ApprovalMode
}

/** A model Claude Code offers on a machine, with the effort levels it supports (empty: none). */
export interface ModelOption {
  value: string
  displayName: string
  description: string
  efforts: EffortLevel[]
}

export type AuthState =
  /** `subscription`: usage counts against a Claude plan, so the SDK's dollar figures aren't charges. */
  | { status: 'ok'; label: string; apiKeyOverride: boolean; subscription: boolean }
  | { status: 'not-logged-in' }
  | { status: 'error'; message: string }

export interface SkillInfo {
  name: string
  description: string
  argumentHint: string
}

export interface NewJobInput {
  projectId: string
  kind: JobKind
  prompt: string
  skill?: string
  title?: string
  jiraKey?: string
  /** Run the job on this new (or existing) branch in its own worktree. */
  branch?: string
  /** Choices left out come from the last ones used; null means Claude Code's default. */
  model?: string | null
  effort?: EffortLevel | null
  mode?: ApprovalMode
  /** Files sent with the first message, which may then have no text. */
  attachments?: AttachmentInput[]
}

export interface JiraSite {
  id: string
  name: string
  url: string
}

export type JiraStatus =
  | { state: 'disconnected'; message?: string }
  | { state: 'connecting' }
  | { state: 'choose-site'; sites: JiraSite[] }
  | { state: 'connected'; site: JiraSite }

export interface JiraCard {
  key: string
  projectKey: string
  summary: string
  status: string
  /** Which list it goes in, from Jira's status category (custom status names vary). */
  stage: 'todo' | 'in-progress' | 'done'
  type: string | null
  priority: string | null
  updated: string | null
  url: string
  /** The Loom project last used for this Jira project, if any. */
  suggestedProjectId: string | null
}

export type LoomEvent =
  | { type: 'job'; job: Job }
  | { type: 'job-removed'; jobId: string }
  | { type: 'item'; jobId: string; entry: TranscriptEntry }
  | { type: 'delta'; jobId: string; text: string }
  | { type: 'activity'; jobId: string; activity: JobActivity | null }
  /** Claude's suggested next message for the job; null clears it. Transient, never stored. */
  | { type: 'suggestion'; jobId: string; text: string | null }
  /** The job's subagents still running, by the id of the Agent call that started each. Transient, never stored. */
  | { type: 'agents'; jobId: string; running: string[] }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-resolved'; requestId: string }
  | { type: 'jira'; status: JiraStatus }
  | { type: 'projects'; lists: ProjectLists }
  | { type: 'host'; state: HostState }
  /** A notification about the job was clicked. */
  | { type: 'open-job'; jobId: string }

export interface PullRequest {
  /** owner/name */
  repo: string
  number: number
  title: string
  url: string
  draft: boolean
  author: string
  updatedAt: string
  /** The PR's head branch; null from an older answer without it. */
  branch: string | null
  /** GitHub's review decision, or worked out from the reviews when the repo requires none. */
  reviewState: 'approved' | 'changes-requested' | 'waiting'
  approvedBy: string[]
  changesRequestedBy: string[]
  /** The last commit's checks; null when it has none. */
  checks: 'passing' | 'failing' | 'running' | null
}

/** A PR someone else opened that you're on as a reviewer: still requested, or your latest review, and not merged. */
export interface ReviewPullRequest extends PullRequest {
  review: 'requested' | 'approved' | 'changes-requested' | 'commented'
}

export type GitHubPullRequests =
  | { state: 'ok'; mine: PullRequest[]; reviewing: ReviewPullRequest[] }
  | { state: 'unavailable'; reason: 'gh-missing' | 'not-logged-in' | 'error'; message: string }

/** A folder's files as relative paths with forward slashes, sorted. */
export interface FileList {
  files: string[]
  /** More files exist than Loom lists. */
  truncated: boolean
}

/** One side of a before/after comparison. */
export type FileSide = { kind: 'text'; text: string } | { kind: 'missing' } | { kind: 'binary' } | { kind: 'too-large' }

/** What a comparison is of: a job's worktree against its branch's start, or a project's folder against HEAD. */
export type CompareScope = { kind: 'job'; id: string } | { kind: 'project'; id: string }

/** Both sides of one changed file. `after` is the file on disk, editable when it's text. */
export interface CompareSides {
  before: FileSide
  after: FileContent | { kind: 'missing' }
}

export type SaveResult = { ok: true; mtimeMs: number } | { ok: false; reason: 'conflict' }

export type FileContent =
  | { kind: 'text'; text: string; mtimeMs: number }
  | { kind: 'binary' }
  | { kind: 'too-large'; size: number }
