import { lastReply, standupDraft } from './standupDraft'
import { notPostedReason, postedLink } from './standupFormat'
import { create } from 'zustand'
import { branchName } from '@shared/branchName'
import type { AttachmentInput } from '@shared/attachments'
import type {
  ChatChoices,
  CoderStatus,
  CoderWorkspace,
  CompareScope,
  ExternalSession,
  FileChange,
  FileContent,
  FileList,
  GitHubPullRequests,
  Host,
  ServerInput,
  ServerResult,
  HostState,
  Job,
  JobActivity,
  JiraCard,
  JiraStatus,
  KerberosStatus,
  KubeFolder,
  KubeSaveInput,
  LoomEvent,
  ModelOption,
  PermissionDecision,
  PermissionRequest,
  Project,
  ProjectLists,
  ProjectRoot,
  RemoteFolder,
  RepoInfo,
  SaveResult,
  SkillInfo,
  TranscriptEntry,
} from '@shared/models'
import { STARTING_CHOICES } from '@shared/models'
import { costVisibleFor, errorText, type AuthView } from './hosts'
import { compareKey, isDirty, toCompareFile, type ChangeRef, type CompareFile } from './compare'
import {
  closeTabs,
  closesWithProject,
  filesKey,
  latestJobId,
  newChatProjectId,
  openTab,
  projectOfFilesKey,
  sameScope,
  tabKey,
  tabScope,
  type EditorTab,
} from './editors'
import { hostsToDropOnLeave, withHost, type Picking } from './picker'
import { defaultGeneralRoot } from './general'
import { dropAction, seenStatuses, withCardIn, type BoardColumn, type SeenStatus } from './board'
import { isViewed, NO_MARKS, useViewed } from './viewed'
import { jobOfWorkKey, keyKept, NO_SELECTION, workKey, type WorkSelection } from './workspace'
import { swapWatched, toggleWatched, WATCH_MAX, watchCandidates, watchedJobs } from './watch'
import { readable } from './repos'
import { jobForCard } from './home'
import { useChatSearch } from './chatSearch'
import type { HistoryFilter } from './history'
import { useDrafts, watchDraftKey } from './drafts'
import { useFind } from './find'
import { readStored, writeStored } from './storage'
import { settlePending, withChoicesOf } from './chatChoices'

export interface JobDraft {
  prompt: string
  title?: string
  jiraKey?: string
}

type JiraCardsView =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; cards: JiraCard[] } | { status: 'error'; message: string }

/** `null` repo = the folder isn't in a git repository. */
type RepoView =
  | { status: 'loading' }
  /** `failed`: it couldn't be read just now (a workspace that is off), so the next look tries again. */
  | { status: 'ready'; repo: RepoInfo | null; failed?: true }

type ChangesView =
  | { status: 'loading'; files?: FileChange[] }
  | { status: 'ready'; files: FileChange[] }
  | { status: 'error'; message: string }

type FilesView =
  | { status: 'loading'; list?: FileList }
  | { status: 'ready'; list: FileList }
  | { status: 'error'; message: string }

/** A file open in an editor tab. `version` changes whenever the text is replaced from disk. */
export type OpenFile =
  | { path: string; status: 'loading' }
  | {
      path: string
      status: 'text'
      text: string
      saved: string
      mtimeMs: number
      version: number
      conflict: boolean
      /** Why the last save failed. */
      saveError?: string
    }
  | { path: string; status: 'binary' }
  | { path: string; status: 'too-large'; size: number }
  | { path: string; status: 'error'; message: string }

export type DiffLayout = 'split' | 'inline'
/** `home`: the sidebar and Home screen; `classic`: VS Code's activity bar, side bars and status bar. */

type CoderWorkspacesView =
  | { status: 'idle' }
  | { status: 'loading'; workspaces?: CoderWorkspace[] }
  | { status: 'ready'; workspaces: CoderWorkspace[] }
  | { status: 'error'; message: string }

/** The user's standup skill (their scrum plugin); run in draft mode, it never posts. */
const STANDUP_SKILL = 'scrum:daily'
const STANDUP_KEY = 'loom.standup'
/** The yes the skill waits for before posting; it replies in the thread and gives the link. */
const STANDUP_POST_MESSAGE =
  "Yes, post it now: reply in the thread of today's message from the configured standup bot in the configured channel, " +
  "with the draft's words exactly (in the skill's posted form). " +
  'If there is no such message today, or more than one, or I already replied in that thread today, do not post and say why. ' +
  'Afterwards give the link to the posted reply.'

/** The day's standup job, and the link to its reply in the thread once posted. */
interface SavedStandup {
  date: string
  jobId: string
  posted?: string
}

export type OutsideSessions =
  | { status: 'loading' }
  | { status: 'ok'; sessions: ExternalSession[] }
  | { status: 'error'; message: string }

export type StandupPost = { status: 'posting' } | { status: 'posted'; link: string } | { status: 'not-posted'; message: string }

type SkillsView = { status: 'loading' } | { status: 'ready'; skills: SkillInfo[] } | { status: 'error'; message: string }

export type ModelsView =
  | { status: 'loading' }
  | { status: 'ready'; models: ModelOption[] }
  | { status: 'error'; message: string }

export interface LoomState {
  /** The local machine's login, for the login screen. */
  auth: AuthView
  /** Login per machine: a host id, or 'local'. */
  auths: Record<string, AuthView>
  authBypassed: boolean
  /** Why the repos and jobs couldn't be loaded at startup; the login screen shows it with a retry. */
  loadError: string | null
  hosts: Host[]
  hostStates: Record<string, HostState>
  coder: CoderStatus | null
  /** The Coder workspaces offered by the location picker; loaded when it opens. */
  coderWorkspaces: CoderWorkspacesView
  /** Hosts the location picker added during this visit; the ones left without projects go when it's left. */
  pickerHosts: string[]
  /** The other machine whose folders the location picker shows; null while it asks which machine. */
  picking: Picking | null
  projects: Project[]
  /** Workspaces: every git repo directly inside is a project. */
  roots: ProjectRoot[]
  /** Hidden projects general chats run in; their jobs show like any other. */
  generalProjects: Project[]
  /** The Chats page's search and repo; kept while the app runs. */
  historyFilter: HistoryFilter
  /** Bumped each time Chats is asked for, so its search box takes focus again. */
  historyFocus: number
  /** Where the next general chat runs: a workspace's id, null for Loom's own folder, undefined to pick for you. */
  generalRootId: string | null | undefined
  jobs: Record<string, Job>
  transcripts: Record<string, TranscriptEntry[]>
  /** Jobs whose conversation is being read; what comes in meanwhile is already in `transcripts`. */
  loadingTranscripts: Record<string, true>
  streaming: Record<string, string>
  /** What each running job is doing now; absent between turns. */
  activities: Record<string, JobActivity>
  /** Each job's subagents still running, by the id of the Agent call that started each; absent when none. */
  agents: Record<string, string[]>
  /** Claude's suggested next message per job, from the last turn. */
  suggestions: Record<string, string>
  permissions: Record<string, PermissionRequest>
  skills: Record<string, SkillsView>
  /** The models Claude Code offers, by project: each project's machine has its own list. */
  models: Record<string, ModelsView>
  repos: Record<string, RepoView>
  /** Changed files by `compareKey`: a job's worktree against where its branch started, a project's folder against `HEAD`. */
  changes: Record<string, ChangesView>
  /** File lists by `compareKey`. */
  files: Record<string, FilesView>
  /** Files shown in job workspaces' Work panes, by `workKey`, and in repos' Files tabs, by `filesKey`. */
  openFiles: Record<string, OpenFile>
  /** Each job workspace's Work pane: changes or files, and the file shown (kept under `workKey(jobId)`). */
  workSelection: Record<string, WorkSelection>
  /** Whether job workspaces show the Work pane beside the conversation. */
  workPaneOpen: boolean
  /** Jobs picked for Watch (at most four, oldest first); empty: Watch picks for you. */
  watched: string[]
  /** Diffs shown in job workspaces' Work panes, by `workKey`. */
  compares: Record<string, CompareFile>
  tabs: EditorTab[]
  activeTab: string | null
  /** The job of the open tab, if it is a job's. */
  activeJobId: string | null
  sideBarOpen: boolean
  /** The job workspace's Work pane's own diff layout: it is narrower, so inline by default. */
  workDiffLayout: DiffLayout
  newJobProjectId: string | null
  newJobDraft: JobDraft | null
  jira: JiraStatus | null
  jiraCards: JiraCardsView
  /** Statuses the cards have been in since the sign-in: the board keeps their columns. */
  boardStatuses: SeenStatus[]
  jiraBusy: boolean
  /** Why a card's last Start working failed, by card key; cleared when it is started again or the cards refresh. */
  cardErrors: Record<string, string>
  /** Cards whose Start working is under way, by card key: a second click does nothing. */
  startingCards: Record<string, true>
  /** Cards Jira is moving to another board column, by card key. */
  movingCards: Record<string, true>
  /** The last choices used: a new job's and the mode of jobs that never chose one. Defaults until loaded. */
  chatChoices: ChatChoices
  /** The empty chat's and New job form's choices, used when the job is created. */
  draftChoices: ChatChoices
  /** The user changed `draftChoices` since they were last set from the last choices: other jobs don't move them then. */
  draftTouched: boolean
  /** Choices picked on a job that the session hasn't answered yet, by job id: the dropdowns show them meanwhile. */
  pendingChoices: Record<string, Partial<ChatChoices>>
  /** Null until the first load finishes. */
  pullRequests: GitHubPullRequests | null
  pullRequestsBusy: boolean
  /** Why the last load or draft failed. */
  standupError: string | null
  /** The scrum plugin isn't installed, so Home shows no standup. */
  standupMissing: boolean
  /** Write update is creating the /scrum:daily job. */
  standupStarting: boolean
  /** The last /scrum:daily job Write update started; it runs without a tab. */
  standupJobId: string | null
  /** The day that job was started (`YYYY-MM-DD`): on the next one Home writes a new standup. */
  standupDate: string | null
  /** The post from that job's last reply. */
  standupDraft: string | null
  /** Each repo's Claude Code sessions that Loom didn't start, for the empty chat's picker; loaded on request. */
  outsideSessions: Record<string, OutsideSessions>
  /** Posting the draft in today's standup thread (through the skill), and how it went. */
  standupPost: StandupPost | null
  /** Kerberos per machine (`hostId ?? 'local'`), as Repos shows it. */
  kerberos: Record<string, KerberosStatus>
  /** Kubeconfig folders per machine (`hostId ?? 'local'`), as Repos shows them. */
  kube: Record<string, KubeFolder[]>
  /** Home shows in place of the editor area; opening any tab hides it. */
  homeOpen: boolean
  /** Bumped each time a job is opened, so its message box takes the focus. */
  jobFocus: number
  /** Jobs whose last message is being sent again. */
  retrying: Record<string, true>

  init(): Promise<void>
  /** Loads the repos and jobs, then everything Home shows; run again from the login screen when it failed. */
  loadApp(): Promise<void>
  checkAuth(): Promise<void>
  loadHosts(): Promise<void>
  checkHostAuth(hostId: string): Promise<void>
  startHost(hostId: string): Promise<void>
  removeHost(hostId: string): Promise<void>
  /** Tries a server, and adds or changes it when that worked; else what it needs from you. */
  connectServer(input: ServerInput): Promise<ServerResult>
  /** Adds a Coder workspace to Loom (or returns the one already there). */
  addHost(workspace: string, agent: string | null): Promise<Host>
  /** `addHost` for the location picker, which removes the host again if it's left without adding anything there. */
  addPickerHost(workspace: string, agent: string | null): Promise<Host>
  /** Something was added on this host: leaving the picker keeps it. */
  keepPickerHost(hostId: string): void
  /** Back, close or switch away: removes the hosts this visit added that still hold nothing. */
  leavePicker(): void
  /** Opens the tab that asks where to add a repo or a workspace; with `host`, straight at that machine's folders. */
  showLocationPicker(mode: 'project' | 'root', host?: Host): void
  /** Shows a machine's home folder in the location picker. */
  pickOn(host: Host): Promise<void>
  /** Re-reads the Coder CLI's login state and, when logged in, its workspaces. */
  loadCoderWorkspaces(): Promise<void>
  bypassAuth(): void
  /** Adds a folder on another machine, or with no target one picked on this computer; false when nothing was added. */
  addProject(target?: RemoteFolder): Promise<boolean>
  removeProject(projectId: string): Promise<void>
  /** Makes each git repo in a folder a project, now and as repos are added; false when nothing was linked. */
  linkRoot(target?: RemoteFolder): Promise<boolean>
  unlinkRoot(rootId: string): Promise<void>
  rescanProjects(): Promise<void>
  showHiddenProjects(rootId: string): Promise<void>
  loadSkills(projectId: string): Promise<void>
  loadModels(projectId: string): Promise<void>
  /** Changes a job's model, effort or mode, shown at once; an open session follows. Reverts and rejects on failure. */
  setJobChoices(jobId: string, patch: Partial<ChatChoices>): Promise<void>
  setDraftChoices(patch: Partial<ChatChoices>): void
  /** A repo's branch and changed-file count; `fresh` reads it again. */
  loadRepo(projectId: string, fresh?: boolean): Promise<void>
  loadChanges(scope: CompareScope): Promise<void>
  editCompare(key: string, text: string): void
  saveCompare(key: string): Promise<void>
  /** Reads both sides again, dropping unsaved edits. */
  reloadCompare(key: string): Promise<void>
  /** Opens a repo's latest conversation, or an empty chat when it has none. */
  openProjectChat(projectId: string): void
  /** Opens an empty chat for a repo (the + buttons); with no repo given, the current one. */
  newChat(projectId: string | null): void
  /** Opens a new general chat (New job): it runs above your repos and can start jobs in them. */
  newGeneralChat(): void
  setGeneralRoot(rootId: string | null): void
  startGeneralChat(text: string, attachments?: AttachmentInput[]): Promise<void>
  /** Turns a repo's empty chat into a job with its first message; rejects (keeping the tab) when that fails. */
  startChat(projectId: string, text: string, attachments?: AttachmentInput[]): Promise<void>
  loadFiles(scope: CompareScope): Promise<void>
  toggleWorkPane(): void
  /** Switches a job workspace's Work pane to its changes or its files, loading the list. */
  showWorkPane(jobId: string, pane: WorkSelection['pane']): void
  /** Shows a file in a job workspace's Work pane: its diff (changes) or the file itself (files). */
  selectWorkFile(jobId: string, path: string, oldPath: string | null): Promise<void>
  /** Opens a repo's Files tab, or shows it again with what's on disk now. */
  showFiles(projectId: string): void
  /** Shows a file in a repo's Files tab, asking first when that would drop unsaved edits. */
  openRepoFile(projectId: string, path: string): Promise<void>
  editFile(key: string, text: string): void
  saveFile(key: string): Promise<void>
  /** Re-reads the file from disk, dropping unsaved edits. */
  reloadFile(key: string): Promise<void>
  openFolder(jobId: string): Promise<void>
  openJob(jobId: string): Promise<void>
  activateTab(key: string): void
  /** Closes a tab; one with unsaved edits asks first. */
  closeTab(key: string): void
  toggleSideBar(): void
  setWorkDiffLayout(layout: DiffLayout): void
  showHome(): void
  /** Opens the Jira board: your cards in a column per status. */
  showBoard(): void
  /** Opens Watch: several jobs side by side, live. */
  showWatch(): void
  /** Opens Repos: your repos by machine, and their chats started outside Loom. */
  showRepos(): void
  /** Opens Chats with its search focused; a `projectId` (null = all) sets its repo and clears the search. */
  showHistory(projectId?: string | null): void
  setHistoryFilter(patch: Partial<HistoryFilter>): void
  /** Reads the branch and changed files of every repo Loom can read now (never connecting to another machine). */
  refreshRepos(): void
  /** `loadKerberos` for this computer and every other machine. */
  loadAllKerberos(): void
  /** Reads a machine's Kerberos setup; its ticket only where Loom is connected. */
  loadKerberos(hostId: string | null): Promise<void>
  /** Stores the principal and password once kinit accepts them; rejects with kinit's reason. */
  setupKerberos(hostId: string | null, principal: string, password: string): Promise<void>
  renewKerberos(hostId: string | null): Promise<void>
  forgetKerberos(hostId: string | null): Promise<void>
  /** Reads a machine's kubeconfig folders; their files only where Loom is connected. */
  loadKube(hostId: string | null): Promise<void>
  /** `path` null on this computer: picked in a dialog. */
  addKubeFolder(hostId: string | null, path: string | null): Promise<void>
  removeKubeFolder(hostId: string | null, path: string): Promise<void>
  saveKube(hostId: string | null, input: KubeSaveInput): Promise<void>
  toggleWatch(jobId: string): void
  /** Shows a job in another one's Watch tile. */
  swapWatch(outId: string, inId: string): void
  /** Forgets your Watch picks, so Watch picks for you again. */
  autoWatch(): void
  /** Drops a card on a board column: Start working, or the workflow step into that status (see `dropAction`). */
  moveCard(card: JiraCard, column: BoardColumn): Promise<void>
  showNewJob(projectId: string | null, draft?: JobDraft): void
  /**
   * Creates a job and opens it. `moveCard`: its Jira card (`input.jiraKey`) is in To do, so it moves to In progress
   * once the job exists; a failed move shows on the card.
   */
  createJob(input: Parameters<typeof window.loom.jobs.create>[0], moveCard?: boolean): Promise<void>
  send(jobId: string, text: string, attachments?: AttachmentInput[]): Promise<void>
  /** Sends a job's last message again, files included, after its turn failed or was stopped. */
  retry(jobId: string): Promise<void>
  stop(jobId: string): Promise<void>
  /** Asks where to save the conversation as a Markdown file. */
  saveConversation(jobId: string): Promise<void>
  removeJob(jobId: string): Promise<void>
  /** Gives a job the user's own title; an empty or unchanged one sends nothing. */
  renameJob(jobId: string, title: string): Promise<void>
  respond(requestId: string, decision: PermissionDecision): Promise<void>
  apply(event: LoomEvent): void
  connectJira(): Promise<void>
  cancelJira(): Promise<void>
  selectJiraSite(siteId: string): Promise<void>
  disconnectJira(): Promise<void>
  loadJiraCards(refresh: boolean): Promise<void>
  loadPullRequests(): Promise<void>
  /** Writes the day's standup the first time the panel shows that day; a restart shows the saved one again. */
  ensureStandup(): Promise<void>
  /**
   * Starts your `/scrum:daily` skill in draft mode as a job in Loom's hidden standup project on this computer, in the
   * background; its post shows in the panel when the turn ends.
   */
  writeStandup(): Promise<void>
  /** Lists a repo's Claude Code sessions started outside Loom. */
  loadOutsideSessions(projectId: string): Promise<void>
  /** Brings one in as a job and shows it in place of the repo's empty chat. */
  importSession(projectId: string, session: ExternalSession): Promise<void>
  /** Asks the standup job to reply with its draft in today's standup thread. */
  postStandup(): Promise<void>
  startFromCard(card: JiraCard): void
  /**
   * One click on a To Do card: a job on the card's own branch in the project remembered for its Jira project, then the
   * card moved to In Progress. Without a remembered project, the pre-filled New job form instead.
   */
  startWorking(card: JiraCard): Promise<void>
}

const api = () => window.loom

const WORK_PANE_KEY = 'loom.workPane'
const WATCH_KEY = 'loom.watch'
const WORK_DIFF_LAYOUT_KEY = 'loom.workDiffLayout'

const DEFAULT_CHOICES: ChatChoices = STARTING_CHOICES

export function jobScope(job: Job): CompareScope {
  return job.worktree ? { kind: 'job', id: job.id } : { kind: 'project', id: job.projectId }
}

/** Dollar figures are hidden on a Claude subscription, where they are API-price estimates, not charges. */
export const useCostVisible = (hostId: string | null) =>
  useLoom((s) => costVisibleFor(s.auths[hostId ?? 'local']))

export const useLoom = create<LoomState>()((set, get) => ({
  auth: { status: 'checking' },
  auths: { local: { status: 'checking' } },
  authBypassed: false,
  loadError: null,
  hosts: [],
  hostStates: {},
  coder: null,
  coderWorkspaces: { status: 'idle' },
  pickerHosts: [],
  picking: null,
  projects: [],
  roots: [],
  generalProjects: [],
  historyFilter: { query: '', projectId: null },
  historyFocus: 0,
  generalRootId: undefined,
  jobs: {},
  transcripts: {},
  loadingTranscripts: {},
  streaming: {},
  activities: {},
  agents: {},
  suggestions: {},
  permissions: {},
  skills: {},
  models: {},
  repos: {},
  changes: {},
  files: {},
  openFiles: {},
  workSelection: {},
  workPaneOpen: readStored(WORK_PANE_KEY) !== 'closed',
  watched: readWatched(),
  compares: {},
  tabs: [],
  activeTab: null,
  activeJobId: null,
  sideBarOpen: true,
  workDiffLayout: readStored(WORK_DIFF_LAYOUT_KEY) === 'split' ? 'split' : 'inline',
  newJobProjectId: null,
  newJobDraft: null,
  jira: null,
  jiraCards: { status: 'idle' },
  boardStatuses: [],
  jiraBusy: false,
  cardErrors: {},
  startingCards: {},
  movingCards: {},
  chatChoices: DEFAULT_CHOICES,
  draftChoices: DEFAULT_CHOICES,
  draftTouched: false,
  pendingChoices: {},
  pullRequests: null,
  pullRequestsBusy: false,
  standupError: null,
  standupMissing: false,
  standupStarting: false,
  standupJobId: null,
  standupDate: null,
  standupDraft: null,
  standupPost: null,
  outsideSessions: {},
  kerberos: {},
  kube: {},
  homeOpen: true,
  jobFocus: 0,
  retrying: {},

  async init() {
    // Back at the window: the job it shows is seen now.
    globalThis.addEventListener?.('focus', () => markRead(get))
    api().onEvent((event) => {
      if (heldEvents) heldEvents.push(event)
      else get().apply(event)
    })
    await get().loadApp()
  },

  async loadApp() {
    set({ loadError: null, auth: { status: 'checking' } })
    // The lists replace what's in the store, so events that come before them wait and go on top.
    const held: LoomEvent[] = []
    heldEvents = held
    try {
      const [lists, jobs, pending, chatChoices] = await Promise.all([
        api().projects.list(),
        api().jobs.list(),
        api().permissions.pending(),
        api().settings.chatChoices(),
      ])
      set({
        chatChoices,
        draftChoices: chatChoices,
        draftTouched: false,
        projects: lists.projects,
        roots: lists.roots,
        generalProjects: lists.general,
        jobs: Object.fromEntries(jobs.map((job) => [job.id, job])),
        permissions: Object.fromEntries(pending.map((request) => [request.id, request])),
      })
    } catch (error) {
      set({ loadError: errorText(error) })
      return
    } finally {
      heldEvents = null
      for (const event of held) get().apply(event)
    }
    void get().loadPullRequests()
    if (get().homeOpen) void get().ensureStandup()
    void get()
      .loadHosts()
      .finally(() => get().loadAllKerberos())
    void api()
      .jira.status()
      .then((jira) => {
        set({ jira })
        if (jira.state === 'connected') void get().loadJiraCards(false)
      })
    await get().checkAuth()
  },

  async checkAuth() {
    set((state) => ({ auth: { status: 'checking' }, auths: { ...state.auths, local: { status: 'checking' } } }))
    let auth: AuthView
    try {
      auth = await api().auth.check()
    } catch (error) {
      auth = { status: 'error', message: errorText(error) }
    }
    set((state) => ({ auth, auths: { ...state.auths, local: auth } }))
  },

  async loadHosts() {
    const { hosts, states } = await api().hosts.list()
    set({ hosts, hostStates: Object.fromEntries(states.map((state) => [state.hostId, state])) })
    // Asked on its own: the CLI can take seconds, and workspaces connect meanwhile.
    const coder = await api()
      .coder.status()
      .catch(() => null)
    if (coder) set({ coder })
  },

  async checkHostAuth(hostId) {
    set((state) => ({ auths: { ...state.auths, [hostId]: { status: 'checking' } } }))
    let auth: AuthView
    try {
      auth = await api().auth.check(hostId)
    } catch (error) {
      auth = { status: 'error', message: error instanceof Error ? error.message : String(error) }
    }
    set((state) => ({ auths: { ...state.auths, [hostId]: auth } }))
  },

  async startHost(hostId) {
    await api().hosts.start(hostId)
  },

  async removeHost(hostId) {
    await api().hosts.remove(hostId)
    set((state) => {
      const { [hostId]: _state, ...hostStates } = state.hostStates
      const { [hostId]: _auth, ...auths } = state.auths
      return { hosts: state.hosts.filter((host) => host.id !== hostId), hostStates, auths }
    })
  },

  async addHost(workspace, agent) {
    const host = await api().hosts.add({ address: workspace, agent })
    set((state) => ({ hosts: withHost(state.hosts, host) }))
    return host
  },

  async connectServer(input) {
    const result = await api().hosts.connect(input)
    if (result.ok) set((state) => ({ hosts: withHost(state.hosts, result.host) }))
    return result
  },

  async addPickerHost(workspace, agent) {
    const known = new Set(get().hosts.map((host) => host.id))
    const host = await get().addHost(workspace, agent)
    if (!known.has(host.id)) set((state) => ({ pickerHosts: [...state.pickerHosts, host.id] }))
    // The picker was left while the host was being added, so nobody else would remove it.
    if (!get().activeTab?.startsWith('location-picker:')) get().leavePicker()
    return host
  },

  keepPickerHost(hostId) {
    set((state) => ({ pickerHosts: state.pickerHosts.filter((id) => id !== hostId) }))
  },

  leavePicker() {
    const { pickerHosts, projects, roots } = get()
    set({ pickerHosts: [], picking: null })
    // Main refuses a host that holds projects, so a race with a late add can't remove a used one.
    for (const hostId of hostsToDropOnLeave(pickerHosts, projects, roots)) void get().removeHost(hostId).catch(() => undefined)
  },

  showLocationPicker(mode, host) {
    showTab(set, get, { kind: 'location-picker', mode })
    if (host) void get().pickOn(host)
    else get().leavePicker()
    if (get().coderWorkspaces.status !== 'loading') void get().loadCoderWorkspaces()
  },

  async pickOn(host) {
    const opening: Picking = { host, status: 'opening' }
    set({ picking: opening })
    const picking = await api()
      .hosts.browse(host.id, null)
      .then(
        (listing): Picking => ({ host, status: 'ready', listing, error: null }),
        // The browser shows the Start banner when the machine turned out to be stopped.
        (error: unknown): Picking => ({ host, status: 'ready', listing: null, error: errorText(error) }),
      )
    // Left, or another machine picked, meanwhile.
    if (get().picking === opening) set({ picking })
  },

  async loadCoderWorkspaces() {
    // The list on screen stays while it refreshes.
    set((state) => ({
      coderWorkspaces: { status: 'loading', workspaces: state.coderWorkspaces.status === 'ready' ? state.coderWorkspaces.workspaces : undefined },
    }))
    try {
      const coder = await api().coder.status()
      set({ coder })
      const workspaces = coder.state === 'ready' ? await api().coder.workspaces() : []
      set({ coderWorkspaces: { status: 'ready', workspaces } })
    } catch (error) {
      set({ coderWorkspaces: { status: 'error', message: errorText(error) } })
    }
  },

  bypassAuth() {
    set({ authBypassed: true })
  },

  async addProject(target) {
    const project = await api().projects.add(target)
    if (project) putProjectLists(set, await api().projects.list())
    return project !== null
  },

  async removeProject(projectId) {
    if (!mayDropRepoEdits(get(), [projectId])) return
    await api().projects.remove(projectId)
    putProjectLists(set, await api().projects.list())
  },

  async linkRoot(target) {
    // The main process sends the new lists as a `projects` event.
    return (await api().projects.linkRoot(target)) !== null
  },

  async unlinkRoot(rootId) {
    const repos = get().projects.filter((project) => project.rootId === rootId)
    if (!mayDropRepoEdits(get(), repos.map((project) => project.id))) return
    await api().projects.unlinkRoot(rootId)
  },

  async rescanProjects() {
    await api().projects.rescan()
  },

  async showHiddenProjects(rootId) {
    await api().projects.showHidden(rootId)
  },

  async loadRepo(projectId, fresh = false) {
    const current = get().repos[projectId]
    if (current?.status === 'loading' || (current && !current.failed && !fresh)) return
    set((state) => ({ repos: { ...state.repos, [projectId]: { status: 'loading' } } }))
    // A folder git can't read is treated like one without git: no worktree option.
    const view: RepoView = await api()
      .projects.repo(projectId)
      .then(
        (repo) => ({ status: 'ready', repo }),
        () => ({ status: 'ready', repo: null, failed: true }),
      )
    set((state) => ({ repos: { ...state.repos, [projectId]: view } }))
  },

  async loadChanges(scope) {
    const key = compareKey(scope)
    await readAgainWhileAsked(`changes ${key}`, async () => {
      const current = get().changes[key]
      const put = (view: ChangesView) => {
        if (scopeExists(get(), scope)) set((state) => ({ changes: { ...state.changes, [key]: view } }))
      }
      put({ status: 'loading', files: current?.status === 'error' ? undefined : current?.files })
      try {
        put({ status: 'ready', files: await (scope.kind === 'job' ? api().jobs.changes(scope.id) : api().projects.changes(scope.id)) })
      } catch (error) {
        put({ status: 'error', message: errorText(error) })
        return
      }
      // Open diffs show the latest version too, unless that would drop unsaved edits.
      for (const workKey of workKeysOf(get(), scope, 'changes')) {
        const file = get().compares[workKey]
        if (file && !isDirty(file)) void get().reloadCompare(workKey)
      }
      const jobId = get().activeJobId
      const job = jobId ? get().jobs[jobId] : undefined
      if (job && sameScope(jobScope(job), scope)) openFirstChange(get, job.id)
    })
  },

  editCompare(key, text) {
    const file = get().compares[key]
    if (file?.status !== 'ready') return
    putCompare(set, key, { ...file, text })
  },

  async saveCompare(key) {
    await saveInTurn(key, async () => {
      const file = get().compares[key]
      const scope = scopeOfTab(get(), key)
      if (!scope || file?.status !== 'ready' || file.mtimeMs === null || !isDirty(file)) return
      const outcome = await saveOutcome(api().compare.save(scope, file.path, file.text, file.mtimeMs), file.text)
      const latest = get().compares[key]
      // Another file may be shown by now, or this one read again.
      if (latest?.status === 'ready' && latest.path === file.path && latest.version === file.version) {
        putCompare(set, key, { ...latest, ...outcome })
      }
      // The change list's line counts now include the saved edit.
      if ('saved' in outcome) void get().loadChanges(scope)
    })
  },

  async reloadCompare(key) {
    const file = get().compares[key]
    const scope = scopeOfTab(get(), key)
    if (file && scope) await readCompare(set, get, key, scope, { path: file.path, oldPath: file.oldPath })
  },

  newChat(projectId) {
    const target = projectId ?? newChatProjectId(get())
    if (!target) return
    showTab(set, get, { kind: 'chat', projectId: target })
  },

  newGeneralChat() {
    set((state) => ({ generalRootId: undefined, draftChoices: state.chatChoices, draftTouched: false }))
    showTab(set, get, { kind: 'general' })
  },

  setGeneralRoot(rootId) {
    set({ generalRootId: rootId })
  },

  async startGeneralChat(text, attachments) {
    const state = get()
    const projectId = await api().general.project(generalRootOf(state))
    const job = await api().jobs.create({ projectId, kind: 'chat', prompt: text, attachments, ...get().draftChoices })
    set((current) => {
      const closed = closeTabs(current.tabs, current.activeTab, (tab) => tab.kind === 'general')
      return {
        jobs: withJob(current.jobs, job),
        ...withTabs(current, closed),
        ...remembered({ ...current, draftTouched: false }, job),
      }
    })
    useDrafts.getState().move('general', tabKey({ kind: 'job', jobId: job.id }))
    await get().openJob(job.id)
  },

  openProjectChat(projectId) {
    const latest = latestJobId(Object.values(get().jobs), projectId)
    if (latest) void get().openJob(latest)
    else showTab(set, get, { kind: 'chat', projectId })
  },

  async startChat(projectId, text, attachments) {
    const job = await api().jobs.create({ projectId, kind: 'chat', prompt: text, attachments, ...get().draftChoices })
    set((state) => {
      const closed = closeTabs(state.tabs, state.activeTab, (tab) => tab.kind === 'chat' && tab.projectId === projectId)
      return {
        jobs: withJob(state.jobs, job),
        ...withTabs(state, closed),
        ...remembered({ ...state, draftTouched: false }, job),
      }
    })
    useDrafts.getState().move(tabKey({ kind: 'chat', projectId }), tabKey({ kind: 'job', jobId: job.id }))
    await get().openJob(job.id)
  },

  async loadFiles(scope) {
    const key = compareKey(scope)
    await readAgainWhileAsked(`files ${key}`, async () => {
      const current = get().files[key]
      const put = (view: FilesView) => {
        if (scopeExists(get(), scope)) set((state) => ({ files: { ...state.files, [key]: view } }))
      }
      put({ status: 'loading', list: current?.status === 'error' ? undefined : current?.list })
      try {
        put({ status: 'ready', list: await api().files.list(scope) })
      } catch (error) {
        put({ status: 'error', message: errorText(error) })
      }
    })
  },

  toggleWorkPane() {
    const workPaneOpen = !get().workPaneOpen
    writeStored(WORK_PANE_KEY, workPaneOpen ? 'open' : 'closed')
    set({ workPaneOpen })
    const jobId = get().activeJobId
    if (jobId) loadWorkList(get, jobId)
  },

  showWorkPane(jobId, pane) {
    const job = get().jobs[jobId]
    if (!job) return
    const current = get().workSelection[jobId] ?? NO_SELECTION
    if (current.pane !== pane) {
      if (!dropWorkFile(set, get, jobId)) return
      set((state) => ({ workSelection: { ...state.workSelection, [jobId]: { pane, path: null, oldPath: null } } }))
    }
    const scope = jobScope(job)
    const key = compareKey(scope)
    if (pane === 'files' && !get().files[key]) void get().loadFiles(scope)
    if (pane === 'changes' && !get().changes[key]) void get().loadChanges(scope)
    else openFirstChange(get, jobId)
  },

  async selectWorkFile(jobId, path, oldPath) {
    const job = get().jobs[jobId]
    if (!job) return
    const current = get().workSelection[jobId] ?? NO_SELECTION
    const shown = current.pane === 'changes' ? get().compares[workKey(jobId)] : get().openFiles[workKey(jobId)]
    // Picking a file that couldn't be read tries again.
    if (current.path === path && shown && shown.status !== 'error') return
    if (!dropWorkFile(set, get, jobId)) return
    set((state) => ({ workSelection: { ...state.workSelection, [jobId]: { ...current, path, oldPath } } }))
    const key = workKey(jobId)
    const scope = jobScope(job)
    if (current.pane === 'changes') {
      putCompare(set, key, { path, oldPath, status: 'loading' })
      await readCompare(set, get, key, scope, { path, oldPath })
      return
    }
    putFile(set, key, { path, status: 'loading' })
    await readFile(set, get, key, scope, path)
  },

  showFiles(projectId) {
    showTab(set, get, { kind: 'files', projectId })
  },

  async openRepoFile(projectId, path) {
    const key = filesKey(projectId)
    const shown = get().openFiles[key]
    // Picking a file that couldn't be read tries again.
    if (shown?.path === path && shown.status !== 'error') return
    if (isOpenFileDirty(shown) && !window.confirm(REPLACE_UNSAVED)) return
    putFile(set, key, { path, status: 'loading' })
    await readFile(set, get, key, { kind: 'project', id: projectId }, path)
  },

  editFile(key, text) {
    const file = get().openFiles[key]
    if (file?.status !== 'text') return
    putFile(set, key, { ...file, text })
  },

  async saveFile(key) {
    await saveInTurn(key, async () => {
      const file = get().openFiles[key]
      const scope = scopeOfTab(get(), key)
      if (!scope || file?.status !== 'text' || file.text === file.saved) return
      const outcome = await saveOutcome(api().files.write(scope, file.path, file.text, file.mtimeMs), file.text)
      const latest = get().openFiles[key]
      // Another file may be shown by now, or this one read again.
      if (latest?.status === 'text' && latest.path === file.path && latest.version === file.version) {
        putFile(set, key, { ...latest, ...outcome })
      }
      if ('saved' in outcome && get().changes[compareKey(scope)]) void get().loadChanges(scope)
    })
  },

  async reloadFile(key) {
    const file = get().openFiles[key]
    const scope = scopeOfTab(get(), key)
    if (file && scope) await readFile(set, get, key, scope, file.path)
  },

  async openFolder(jobId) {
    await api().jobs.openFolder(jobId)
  },

  async loadSkills(projectId) {
    const current = get().skills[projectId]
    if (current?.status === 'ready' || current?.status === 'loading') return
    set((state) => ({ skills: { ...state.skills, [projectId]: { status: 'loading' } } }))
    try {
      const skills = await api().skills.list(projectId)
      set((state) => ({ skills: { ...state.skills, [projectId]: { status: 'ready', skills } } }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set((state) => ({ skills: { ...state.skills, [projectId]: { status: 'error', message } } }))
    }
  },

  async loadModels(projectId) {
    const current = get().models[projectId]
    if (current?.status === 'ready' || current?.status === 'loading') return
    const put = (view: ModelsView) => set((state) => ({ models: { ...state.models, [projectId]: view } }))
    put({ status: 'loading' })
    try {
      put({ status: 'ready', models: await api().models.list(projectId) })
    } catch (error) {
      put({ status: 'error', message: errorText(error) })
    }
  },

  async setJobChoices(jobId, patch) {
    const putPending = (next: (pending: Partial<ChatChoices> | undefined) => Partial<ChatChoices> | undefined) =>
      set((state) => {
        const { [jobId]: current, ...others } = state.pendingChoices
        const pending = next(current)
        return { pendingChoices: pending ? { ...others, [jobId]: pending } : others }
      })
    putPending((pending) => ({ ...pending, ...patch }))
    try {
      const returned = await api().jobs.setChoices(jobId, patch)
      set((state) => {
        const current = state.jobs[jobId]
        if (!current) return {}
        return { jobs: { ...state.jobs, [jobId]: withChoicesOf(current, returned, patch) }, ...remembered(state, returned) }
      })
    } finally {
      // Applied: the job now holds the pick. Refused: the stored choice shows again.
      putPending((pending) => settlePending(pending, patch))
    }
  },

  setDraftChoices(patch) {
    set((state) => ({ draftChoices: { ...state.draftChoices, ...patch }, draftTouched: true }))
  },

  async openJob(jobId) {
    showTab(set, get, { kind: 'job', jobId })
    markRead(get)
    set((state) => ({ jobFocus: state.jobFocus + 1 }))
    await loadTranscript(set, get, jobId)
  },

  activateTab(key) {
    const tab = get().tabs.find((open) => tabKey(open) === key)
    if (tab?.kind === 'job') void get().openJob(tab.jobId)
    else if (tab) showTab(set, get, tab)
  },

  closeTab(key) {
    if (key.startsWith('location-picker:')) get().leavePicker()
    // A job tab takes its Work pane's open file with it.
    const work = key.startsWith('job:') ? workKey(key.slice('job:'.length)) : null
    const dirty = (k: string | null) => k !== null && (isDirty(get().compares[k]) || isOpenFileDirty(get().openFiles[k]))
    if ((dirty(key) || dirty(work)) && !window.confirm('This file has unsaved changes. Close it anyway and lose them?')) return
    // What was typed in a chat or form that never started goes with its tab; a job keeps its unsent message.
    if (key === 'general' || key.startsWith('chat:')) useDrafts.getState().drop(key)
    if (key === 'new-job') useDrafts.getState().dropNewJob()
    const wasActive = get().activeTab === key
    set((state) => {
      const closed = closeTabs(state.tabs, state.activeTab, (tab) => tabKey(tab) === key)
      const gone = (entry: [string, unknown]) => entry[0] !== key && entry[0] !== work
      const openFiles = Object.fromEntries(Object.entries(state.openFiles).filter(gone))
      const compares = Object.fromEntries(Object.entries(state.compares).filter(gone))
      const workSelection = work ? withoutKey(state.workSelection, key.slice('job:'.length)) : state.workSelection
      return { ...withTabs(state, closed), openFiles, compares, workSelection }
    })
    const next = get().activeTab
    if (!next) get().showHome()
    // Closing a tab in the background leaves the one showing alone.
    else if (wasActive) get().activateTab(next)
  },

  toggleSideBar() {
    set((state) => ({ sideBarOpen: !state.sideBarOpen }))
  },

  setWorkDiffLayout(layout) {
    writeStored(WORK_DIFF_LAYOUT_KEY, layout)
    set({ workDiffLayout: layout })
  },

  showHome() {
    useFind.getState().leave(null)
    set({ homeOpen: true })
    void get().ensureStandup()
  },

  showRepos() {
    showTab(set, get, { kind: 'repos' })
    get().refreshRepos()
  },

  showHistory(projectId) {
    showTab(set, get, { kind: 'history' })
    set((state) => ({
      historyFocus: state.historyFocus + 1,
      ...(projectId === undefined ? {} : { historyFilter: { query: '', projectId } }),
    }))
    useChatSearch.getState().search(get().historyFilter)
  },

  setHistoryFilter(patch) {
    set((state) => ({ historyFilter: { ...state.historyFilter, ...patch } }))
    useChatSearch.getState().search(get().historyFilter)
  },

  refreshRepos() {
    const { projects, hostStates } = get()
    for (const project of projects) if (readable(project.hostId, hostStates)) void get().loadRepo(project.id, true)
    get().loadAllKerberos()
    for (const hostId of [null, ...get().hosts.map((host) => host.id)]) void get().loadKube(hostId)
  },

  loadAllKerberos() {
    for (const hostId of [null, ...get().hosts.map((host) => host.id)]) void get().loadKerberos(hostId)
  },

  async loadKerberos(hostId) {
    const status = await api()
      .kerberos.status(hostId, readable(hostId, get().hostStates))
      .catch(() => null)
    if (status) putKerberos(set, hostId, status)
  },

  async setupKerberos(hostId, principal, password) {
    putKerberos(set, hostId, await api().kerberos.setup(hostId, principal, password))
  },

  async renewKerberos(hostId) {
    putKerberos(set, hostId, await api().kerberos.renew(hostId))
  },

  async forgetKerberos(hostId) {
    await api().kerberos.forget(hostId)
    await get().loadKerberos(hostId)
  },

  async loadKube(hostId) {
    const folders = await api()
      .kube.list(hostId)
      .catch(() => null)
    if (folders) putKube(set, hostId, folders)
  },

  async addKubeFolder(hostId, path) {
    putKube(set, hostId, await api().kube.addFolder(hostId, path))
  },

  async removeKubeFolder(hostId, path) {
    putKube(set, hostId, await api().kube.removeFolder(hostId, path))
  },

  async saveKube(hostId, input) {
    putKube(set, hostId, await api().kube.save(hostId, input))
  },

  showWatch() {
    showTab(set, get, { kind: 'watch' })
    for (const id of shownInWatch(get())) void loadTranscript(set, get, id)
  },

  toggleWatch(jobId) {
    // With nothing picked Watch shows its own picks, so the first toggle starts from those.
    const watched = toggleWatched(shownInWatch(get()), jobId)
    putWatched(set, watched)
    if (watched.includes(jobId)) void loadTranscript(set, get, jobId)
  },

  swapWatch(outId, inId) {
    putWatched(set, swapWatched(shownInWatch(get()), outId, inId))
    void loadTranscript(set, get, inId)
  },

  autoWatch() {
    putWatched(set, [])
    loadNewInWatch(set, get)
  },

  showBoard() {
    showTab(set, get, { kind: 'board' })
    if (get().jira?.state === 'connected' && get().jiraCards.status !== 'ready') void get().loadJiraCards(false)
  },

  async moveCard(card, column) {
    const state = get()
    if (state.movingCards[card.key] || state.startingCards[card.key]) return
    const action = dropAction(card, column, jobForCard(Object.values(state.jobs), card.key) !== null)
    if (action === 'none') return
    if (action === 'start') return get().startWorking(card)
    set((current) => ({
      movingCards: { ...current.movingCards, [card.key]: true },
      cardErrors: withoutKey(current.cardErrors, card.key),
      jiraCards:
        current.jiraCards.status === 'ready'
          ? { ...current.jiraCards, cards: withCardIn(current.jiraCards.cards, card.key, column) }
          : current.jiraCards,
    }))
    let failure: string | null = null
    try {
      await api().jira.moveTo(card.key, column.status)
    } catch (error) {
      failure = errorText(error)
    }
    set((current) => ({ movingCards: withoutKey(current.movingCards, card.key) }))
    // Jira's answer replaces the guess, and puts the card back when the move failed.
    await get().loadJiraCards(true)
    if (failure) set((current) => ({ cardErrors: { ...current.cardErrors, [card.key]: failure } }))
  },

  showNewJob(projectId, draft) {
    const newJobProjectId = projectId ?? get().projects[0]?.id ?? null
    set((state) => ({
      newJobProjectId,
      newJobDraft: draft ?? null,
      draftChoices: state.chatChoices,
      draftTouched: false,
    }))
    showTab(set, get, { kind: 'new-job' })
    if (newJobProjectId) {
      void get().loadRepo(newJobProjectId)
      void get().loadModels(newJobProjectId)
    }
  },

  async createJob(input, moveCard = false) {
    const job = await api().jobs.create(input)
    putCreatedJob(set, job)
    const key = input.jiraKey
    if (moveCard && key) void moveToInProgress(set, get, key)
    await get().openJob(job.id)
  },

  async send(jobId, text, attachments) {
    await api().jobs.send(jobId, text, attachments)
  },

  async retry(jobId) {
    if (get().retrying[jobId]) return
    set((state) => ({ retrying: { ...state.retrying, [jobId]: true } }))
    try {
      await api().jobs.retry(jobId)
    } finally {
      set((state) => ({ retrying: withoutKey(state.retrying, jobId) }))
    }
  },

  async saveConversation(jobId) {
    await api().jobs.saveConversation(jobId)
  },

  async stop(jobId) {
    await api().jobs.stop(jobId)
  },

  async removeJob(jobId) {
    await api().jobs.remove(jobId)
  },

  async renameJob(jobId, title) {
    const trimmed = title.trim()
    if (!trimmed || trimmed === get().jobs[jobId]?.title) return
    const job = await api().jobs.rename(jobId, trimmed)
    // A job event that came in meanwhile (its turn ending) is newer than this reply.
    set((state) => ({ jobs: withJob(state.jobs, job) }))
  },

  async respond(requestId, decision) {
    await api().permissions.respond(requestId, decision)
  },

  apply(event) {
    switch (event.type) {
      case 'job': {
        const before = get().jobs[event.job.id]
        const seen = event.job.unread && isWatching(get(), event.job.id)
        set((state) => ({ jobs: { ...state.jobs, [event.job.id]: seen ? { ...event.job, unread: false } : event.job } }))
        if (seen) void api().jobs.markRead(event.job.id)
        loadNewInWatch(set, get)
        if (before && turnEnded(before.status, event.job.status)) {
          if (event.job.id === get().standupJobId) {
            if (get().standupPost?.status === 'posting') void loadPostResult(set, event.job.id)
            else void loadStandupDraft(set, event.job.id)
          }
          // A job without its own worktree edits the project folder itself.
          const scope = jobScope(event.job)
          const key = compareKey(scope)
          if (get().changes[key]) void get().loadChanges(scope)
          if (get().files[key]) void get().loadFiles(scope)
          // Claude may have edited open files; take its version unless you have unsaved edits.
          for (const fileKey of workKeysOf(get(), scope, 'files')) reloadUnedited(get, fileKey)
          if (scope.kind === 'project' && get().tabs.some((tab) => tab.kind === 'files' && tab.projectId === scope.id)) {
            reloadUnedited(get, filesKey(scope.id))
            void get().loadRepo(scope.id, true)
          }
        }
        return
      }
      case 'open-job':
        void get().openJob(event.jobId)
        return
      case 'job-removed': {
        const showing = get().activeTab
        set((state) => {
          const scope: CompareScope = { kind: 'job', id: event.jobId }
          const scopeKey = compareKey(scope)
          const { [event.jobId]: _job, ...jobs } = state.jobs
          const { [event.jobId]: _transcript, ...transcripts } = state.transcripts
          const { [scopeKey]: _changes, ...changes } = state.changes
          const { [event.jobId]: _activity, ...activities } = state.activities
          const { [event.jobId]: _agents, ...agents } = state.agents
          const { [event.jobId]: _suggestion, ...suggestions } = state.suggestions
          const { [scopeKey]: _files, ...files } = state.files
          const closed = closeTabs(state.tabs, state.activeTab, (tab) => sameScope(tabScope(tab), scope))
          const openFiles = withoutClosed(state.openFiles, closed.tabs)
          const compares = withoutClosed(state.compares, closed.tabs)
          const permissions = Object.fromEntries(
            Object.entries(state.permissions).filter(([, request]) => request.jobId !== event.jobId),
          )
          return {
            jobs,
            transcripts,
            changes,
            activities,
            agents,
            suggestions,
            files,
            openFiles,
            compares,
            permissions,
            streaming: withoutKey(state.streaming, event.jobId),
            workSelection: withoutKey(state.workSelection, event.jobId),
            pendingChoices: withoutKey(state.pendingChoices, event.jobId),
            ...withTabs(state, closed),
          }
        })
        useDrafts.getState().drop(tabKey({ kind: 'job', jobId: event.jobId }))
        useDrafts.getState().drop(watchDraftKey(event.jobId))
        const { watched, activeTab, homeOpen } = get()
        if (watched.includes(event.jobId)) {
          const left = watched.filter((id) => id !== event.jobId)
          writeStored(WATCH_KEY, JSON.stringify(left))
          set({ watched: left })
        }
        if (activeTab && activeTab !== showing && !homeOpen) get().activateTab(activeTab)
        loadNewInWatch(set, get)
        return
      }
      case 'item':
        set((state) => {
          const streaming =
            event.entry.item.kind === 'assistant' || event.entry.item.kind === 'result'
              ? { ...state.streaming, [event.jobId]: '' }
              : state.streaming
          const current = state.transcripts[event.jobId]
          // Jobs never opened load their whole transcript when they are.
          if (!current) return { streaming }
          return {
            streaming,
            transcripts: { ...state.transcripts, [event.jobId]: mergeEntries(current, [event.entry]) },
          }
        })
        return
      case 'activity':
        set((state) => {
          const { [event.jobId]: _previous, ...rest } = state.activities
          return { activities: event.activity ? { ...rest, [event.jobId]: event.activity } : rest }
        })
        return
      case 'agents':
        set((state) => {
          const { [event.jobId]: _previous, ...rest } = state.agents
          return { agents: event.running.length > 0 ? { ...rest, [event.jobId]: event.running } : rest }
        })
        return
      case 'suggestion':
        set((state) => {
          const { [event.jobId]: _previous, ...rest } = state.suggestions
          return { suggestions: event.text ? { ...rest, [event.jobId]: event.text } : rest }
        })
        return
      case 'delta':
        set((state) => ({
          streaming: { ...state.streaming, [event.jobId]: (state.streaming[event.jobId] ?? '') + event.text },
        }))
        return
      case 'permission':
        set((state) => ({ permissions: { ...state.permissions, [event.request.id]: event.request } }))
        return
      case 'permission-resolved':
        set((state) => {
          const { [event.requestId]: _resolved, ...permissions } = state.permissions
          return { permissions }
        })
        return
      case 'host': {
        const { hostId, connection } = event.state
        const before = get().hostStates[hostId]?.connection
        set((state) => ({ hostStates: { ...state.hostStates, [hostId]: event.state } }))
        if (!get().hosts.some((host) => host.id === hostId)) void get().loadHosts()
        // A machine just reached: learn its Claude login (for cost display) unless it's known or on its way.
        const auth = get().auths[hostId]?.status
        if (connection === 'connected' && before !== 'connected' && auth !== 'ok' && auth !== 'checking') {
          void get().checkHostAuth(hostId)
        }
        // The open job's changes or files, if they couldn't be read before.
        const { activeJobId, jobs } = get()
        if (connection === 'connected' && activeJobId && jobs[activeJobId]) {
          if (scopeHostId(get(), jobScope(jobs[activeJobId])) === hostId) loadWorkList(get, activeJobId)
        }
        const shownRepo = projectOfFilesKey(get().activeTab ?? '')
        if (connection === 'connected' && shownRepo && projectById(get(), shownRepo)?.hostId === hostId) {
          const list = get().files[compareKey({ kind: 'project', id: shownRepo })]
          if (!list || list.status === 'error') loadRepoFiles(get, shownRepo)
        }
        // Its Kerberos ticket can be read now.
        if (connection === 'connected' && before !== 'connected') void get().loadKerberos(hostId)
        // Repos shows this machine's branches and changes once it can be read.
        if (connection === 'connected' && before !== 'connected' && get().tabs.some((tab) => tab.kind === 'repos')) {
          for (const project of get().projects) if (project.hostId === hostId) void get().loadRepo(project.id, true)
        }
        return
      }
      case 'projects':
        putProjectLists(set, event.lists)
        return
      case 'jira': {
        const wasConnected = get().jira?.state === 'connected'
        set({ jira: event.status })
        if (event.status.state === 'connected' && !wasConnected) void get().loadJiraCards(true)
        if (event.status.state !== 'connected') forgetJiraCards(set)
        return
      }
    }
  },

  async connectJira() {
    set({ jira: await api().jira.connect() })
  },

  async cancelJira() {
    await api().jira.cancelConnect()
  },

  async selectJiraSite(siteId) {
    set({ jira: await api().jira.selectSite(siteId) })
  },

  async disconnectJira() {
    set({ jira: await api().jira.disconnect() })
    forgetJiraCards(set)
  },

  loadJiraCards(refresh) {
    if (get().jiraBusy) {
      // What a running load brings may be older than the change this refresh is for, so another follows it.
      if (refresh) jiraAgain = true
      return jiraLoad
    }
    const load = async (fresh: boolean) => {
      const asked = jiraSession
      try {
        const cards = await api().jira.cards(fresh)
        // Signed out meanwhile: these cards are the old account's.
        if (asked === jiraSession) {
          set((state) => ({
            jiraCards: { status: 'ready', cards },
            boardStatuses: seenStatuses(state.boardStatuses, cards),
            cardErrors: {},
          }))
        }
      } catch (error) {
        if (asked === jiraSession) set({ jiraCards: { status: 'error', message: errorText(error) } })
      }
    }
    jiraAgain = false
    // Old cards stay on screen during a refresh.
    set((state) => ({ jiraBusy: true, jiraCards: state.jiraCards.status === 'ready' ? state.jiraCards : { status: 'loading' } }))
    jiraLoad = (async () => {
      await load(refresh)
      while (jiraAgain) {
        jiraAgain = false
        await load(true)
      }
      set({ jiraBusy: false })
    })()
    return jiraLoad
  },

  async loadPullRequests() {
    if (get().pullRequestsBusy) return
    set({ pullRequestsBusy: true })
    try {
      set({ pullRequests: await api().github.pullRequests() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set({ pullRequests: { state: 'unavailable', reason: 'error', message } })
    } finally {
      set({ pullRequestsBusy: false })
    }
  },

  async ensureStandup() {
    const { standupJobId, standupDate, standupStarting, standupPost } = get()
    if (standupStarting || standupPost?.status === 'posting') return
    // Loom may stay open overnight: yesterday's doesn't count for today.
    if (standupJobId && (standupDate ?? localDay()) === localDay()) return
    const saved = savedStandup()
    const job = saved && saved.date === localDay() ? get().jobs[saved.jobId] : undefined
    // A run cut off by a restart, stopped or failed is written again.
    if (!job || job.lastOutcome === 'stopped' || job.lastOutcome === 'failed') {
      return get().writeStandup()
    }
    set({ standupJobId: job.id, standupDate: localDay(), standupPost: saved?.posted ? { status: 'posted', link: saved.posted } : null })
    // Still running: its turn end loads the post.
    if (job.status === 'idle' || job.status === 'failed') await loadStandupDraft(set, job.id)
  },

  async loadOutsideSessions(projectId) {
    if (get().outsideSessions[projectId]?.status === 'loading') return
    const put = (value: OutsideSessions) =>
      set((state) => ({ outsideSessions: { ...state.outsideSessions, [projectId]: value } }))
    put({ status: 'loading' })
    try {
      put({ status: 'ok', sessions: await api().sessions.list(projectId) })
    } catch (error) {
      put({ status: 'error', message: errorText(error) })
    }
  },

  async importSession(projectId, session) {
    const job = await api().sessions.import(projectId, session)
    set((state) => {
      const closed = closeTabs(state.tabs, state.activeTab, (tab) => tab.kind === 'chat' && tab.projectId === projectId)
      const listed = state.outsideSessions[projectId]
      return {
        jobs: withJob(state.jobs, job),
        ...withTabs(state, closed),
        outsideSessions:
          listed?.status === 'ok'
            ? {
                ...state.outsideSessions,
                [projectId]: { ...listed, sessions: listed.sessions.filter((row) => row.sessionId !== session.sessionId) },
              }
            : state.outsideSessions,
      }
    })
    useDrafts.getState().move(tabKey({ kind: 'chat', projectId }), tabKey({ kind: 'job', jobId: job.id }))
    await get().openJob(job.id)
  },

  async postStandup() {
    const { standupJobId, standupDate, standupDraft, standupPost } = get()
    if (!standupJobId || standupDraft === null || standupPost?.status === 'posting') return
    if ((standupDate ?? localDay()) !== localDay()) {
      return set({ standupPost: { status: 'not-posted', message: 'This standup is from an earlier day. Write it again first.' } })
    }
    const posted = postedToday()
    if (posted) return set({ standupPost: { status: 'posted', link: posted } })
    set({ standupPost: { status: 'posting' } })
    try {
      await api().jobs.send(standupJobId, STANDUP_POST_MESSAGE)
    } catch (error) {
      set({ standupPost: { status: 'not-posted', message: errorText(error) } })
    }
  },

  async writeStandup() {
    if (get().standupStarting) return
    const { draftChoices } = get()
    set({ standupStarting: true, standupError: null })
    try {
      const projectId = await api().standup.project()
      const skills = await api().skills.list(projectId)
      if (!skills.some((skill) => skill.name === STANDUP_SKILL)) {
        return set({ standupMissing: true })
      }
      set({ standupMissing: false })
      const job = await api().jobs.create({
        projectId,
        kind: 'skill',
        skill: STANDUP_SKILL,
        prompt: 'draft',
        title: 'Standup',
        // The skill picks its own model (Haiku); a chat model here would override it.
        model: null,
        effort: null,
        // Plan mode would stop the routine before it gathers anything.
        mode: draftChoices.mode === 'plan' ? 'default' : draftChoices.mode,
      })
      // Posted already today: the new draft can't be posted again.
      const posted = postedToday()
      set((state) => ({
        jobs: withJob(state.jobs, job),
        standupJobId: job.id,
        standupDate: localDay(),
        standupDraft: null,
        standupPost: posted ? { status: 'posted', link: posted } : null,
      }))
      saveStandup(posted ? { date: localDay(), jobId: job.id, posted } : { date: localDay(), jobId: job.id })
    } catch (error) {
      set({ standupError: errorText(error) })
    } finally {
      set({ standupStarting: false })
    }
  },

  startFromCard(card) {
    const { projects, newJobProjectId } = get()
    const known = (id: string | null) => (id && projects.some((p) => p.id === id) ? id : null)
    const projectId = known(card.suggestedProjectId) ?? known(newJobProjectId) ?? projects[0]?.id ?? null
    get().showNewJob(projectId, {
      jiraKey: card.key,
      title: `${card.key} ${card.summary}`,
      prompt: cardPrompt(card),
    })
  },

  async startWorking(card) {
    if (get().startingCards[card.key]) return
    const projectId = rememberedProject(card, get().projects)
    if (!projectId) return get().startFromCard(card)
    const showError = (message: string) => set((state) => ({ cardErrors: { ...state.cardErrors, [card.key]: message } }))
    set((state) => ({
      startingCards: { ...state.startingCards, [card.key]: true },
      cardErrors: withoutKey(state.cardErrors, card.key),
    }))
    try {
      const title = `${card.key} ${card.summary}`
      let job: Job
      try {
        job = await api().jobs.create({
          projectId,
          kind: 'chat',
          prompt: cardPrompt(card),
          title,
          jiraKey: card.key,
          branch: branchName(title),
          ...get().draftChoices,
        })
      } catch (error) {
        return showError(errorText(error))
      }
      // The job exists from here on, so the card moves even if its conversation fails to open.
      putCreatedJob(set, job)
      await get().openJob(job.id)
      await moveToInProgress(set, get, card.key)
    } finally {
      set((state) => ({ startingCards: withoutKey(state.startingCards, card.key) }))
    }
  },
}))

/** The project Loom remembers for the card's Jira project, if Loom still has it; null means use the New job form. */
export function rememberedProject(card: JiraCard, projects: Pick<Project, 'id'>[]): string | null {
  const id = card.suggestedProjectId
  return id && projects.some((project) => project.id === id) ? id : null
}

/** Stores a job main just created, closing the New job form and following its choices. */
function putCreatedJob(set: Setter, job: Job): void {
  set((state) => {
    const closed = closeTabs(state.tabs, state.activeTab, (tab) => tab.kind === 'new-job')
    return {
      jobs: withJob(state.jobs, job),
      ...withTabs(state, closed),
      newJobProjectId: null,
      ...remembered({ ...state, draftTouched: false }, job),
    }
  })
  useDrafts.getState().dropNewJob()
}

function movedToInProgress(view: JiraCardsView, key: string): JiraCardsView {
  if (view.status !== 'ready') return view
  const cards = view.cards.map((card) =>
    card.key === key ? { ...card, stage: 'in-progress' as const, status: 'In Progress' } : card,
  )
  return { ...view, cards }
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const { [key]: _removed, ...rest } = record
  return rest
}

/** Adds a job main returned, unless an event that came in meanwhile holds a newer one. */
function withJob(jobs: Record<string, Job>, job: Job): Record<string, Job> {
  const current = jobs[job.id]
  return current && current.updatedAt > job.updatedAt ? jobs : { ...jobs, [job.id]: job }
}

/** The tabs left after closing some: the open job follows the tab now active, and with none left Home shows. */
function withTabs(
  state: LoomState,
  closed: { tabs: EditorTab[]; active: string | null },
): Pick<LoomState, 'tabs' | 'activeTab' | 'activeJobId' | 'homeOpen'> {
  const active = closed.tabs.find((tab) => tabKey(tab) === closed.active)
  return {
    tabs: closed.tabs,
    activeTab: closed.active,
    activeJobId: active?.kind === 'job' ? active.jobId : null,
    homeOpen: state.homeOpen || !active,
  }
}

/** False once a job is deleted, so a read that ends after that stores nothing. */
function scopeExists(state: LoomState, scope: CompareScope): boolean {
  return scope.kind === 'project' || Boolean(state.jobs[scope.id])
}

/** Reads under way, by what they read; true when it was asked for again meanwhile. */
const reading = new Map<string, boolean>()

/** Runs `read`, and once more if it's asked for while it runs: what the running one brings may already be old. */
async function readAgainWhileAsked(key: string, read: () => Promise<void>): Promise<void> {
  if (reading.has(key)) {
    reading.set(key, true)
    return
  }
  try {
    do {
      reading.set(key, false)
      await read()
    } while (reading.get(key))
  } finally {
    reading.delete(key)
  }
}

/** One save per file at a time: a second one sent with the first's mtime would report a conflict with ourselves. */
function saveInTurn(key: string, save: () => Promise<void>): Promise<void> {
  return readAgainWhileAsked(`save ${key}`, save)
}

/** How a save changes the open file. */
async function saveOutcome(
  save: Promise<SaveResult>,
  text: string,
): Promise<{ saved: string; mtimeMs: number; conflict: false; saveError: undefined } | { conflict: true } | { saveError: string }> {
  try {
    const result = await save
    return result.ok ? { saved: text, mtimeMs: result.mtimeMs, conflict: false, saveError: undefined } : { conflict: true }
  } catch (error) {
    return { saveError: errorText(error) }
  }
}

/** Events held back while the lists load; null once they go straight to the store. */
let heldEvents: LoomEvent[] | null = null

/** Bumped when Jira is signed out, so cards still on their way are dropped. */
let jiraSession = 0
let jiraLoad: Promise<void> = Promise.resolve()
let jiraAgain = false

function forgetJiraCards(set: Setter): void {
  jiraSession++
  jiraAgain = false
  set(() => ({ jiraCards: { status: 'idle' }, boardStatuses: [] }))
}

type Setter = (update: (state: LoomState) => Partial<LoomState>) => void

/** Takes new project lists, closing the tabs of projects that are gone or hidden. */
function putProjectLists(set: Setter, lists: ProjectLists): void {
  set((state) => {
    const kept = new Set([...lists.projects, ...lists.general].map((project) => project.id))
    const closed = closeTabs(state.tabs, state.activeTab, (tab) => closesWithProject(tab, kept))
    return {
      projects: lists.projects,
      roots: lists.roots,
      generalProjects: lists.general,
      ...withTabs(state, closed),
      openFiles: withoutClosed(state.openFiles, closed.tabs),
    }
  })
}

function putKerberos(set: Setter, hostId: string | null, status: KerberosStatus): void {
  set((state) => ({ kerberos: { ...state.kerberos, [hostId ?? 'local']: status } }))
}

function putKube(set: Setter, hostId: string | null, folders: KubeFolder[]): void {
  set((state) => ({ kube: { ...state.kube, [hostId ?? 'local']: folders } }))
}

function putCompare(set: Setter, key: string, file: CompareFile): void {
  set((state) => ({ compares: { ...state.compares, [key]: file } }))
}

function putFile(set: Setter, key: string, file: OpenFile): void {
  set((state) => ({ openFiles: { ...state.openFiles, [key]: file } }))
}

const REPLACE_UNSAVED = 'This file has unsaved changes. Open another one and lose them?'

/** Without the files or diffs whose tab is gone. */
function withoutClosed<T>(open: Record<string, T>, tabs: EditorTab[]): Record<string, T> {
  const openKeys = new Set(tabs.map(tabKey))
  return Object.fromEntries(Object.entries(open).filter(([key]) => keyKept(tabs, openKeys, key)))
}

/** Asks before repos leave Loom whose Files tab has unsaved edits. */
function mayDropRepoEdits(state: LoomState, projectIds: string[]): boolean {
  const unsaved = projectIds.some((id) => isOpenFileDirty(state.openFiles[filesKey(id)]))
  return !unsaved || window.confirm('A file open from here has unsaved changes. Remove it anyway and lose them?')
}

function reloadUnedited(get: () => LoomState, key: string): void {
  const file = get().openFiles[key]
  if (file && !isOpenFileDirty(file)) void get().reloadFile(key)
}

export function isOpenFileDirty(file: OpenFile | undefined): boolean {
  return file?.status === 'text' && file.text !== file.saved
}

/**
 * Main keeps a new or changed job's choices as the last ones; the store follows, and so does the empty chat or New job
 * form unless the user changed its choices.
 */
function remembered(
  state: LoomState,
  job: Job,
): Pick<LoomState, 'chatChoices'> | Pick<LoomState, 'chatChoices' | 'draftChoices' | 'draftTouched'> {
  const choices: ChatChoices = { model: job.model, effort: job.effort, mode: job.mode ?? state.chatChoices.mode }
  return state.draftTouched ? { chatChoices: choices } : { chatChoices: choices, draftChoices: choices, draftTouched: false }
}

/** The folder behind a Work pane's key or a Files tab's. */
function scopeOfTab(state: LoomState, key: string): CompareScope | null {
  const projectId = projectOfFilesKey(key)
  if (projectId) return { kind: 'project', id: projectId }
  const workJob = jobOfWorkKey(key)
  const job = workJob ? state.jobs[workJob] : undefined
  return job ? jobScope(job) : null
}

/** The Work pane keys showing `pane` of a folder: every job working in it (jobs without a worktree share theirs). */
function workKeysOf(state: LoomState, scope: CompareScope, pane: WorkSelection['pane']): string[] {
  return Object.entries(state.workSelection)
    .filter(([jobId, selection]) => {
      const job = state.jobs[jobId]
      return job && selection.pane === pane && sameScope(jobScope(job), scope)
    })
    .map(([jobId]) => workKey(jobId))
}

/** Opens or focuses a tab. */
function showTab(set: Setter, get: () => LoomState, tab: EditorTab): void {
  const leaving = get().activeTab
  if (leaving?.startsWith('location-picker:') && leaving !== tabKey(tab)) get().leavePicker()
  useFind.getState().leave(tab.kind === 'job' ? tab.jobId : null)
  set((state) => ({
    tabs: openTab(state.tabs, state.activeTab, tab),
    activeTab: tabKey(tab),
    homeOpen: false,
    activeJobId: tab.kind === 'job' ? tab.jobId : null,
  }))
  checkHostAuthOnce(get, tabScope(tab))
  if (tab.kind === 'job') loadWorkList(get, tab.jobId)
  // A conversation's Model dropdown lists what its project's machine offers.
  const projectId = tab.kind === 'job' ? get().jobs[tab.jobId]?.projectId : tab.kind === 'chat' ? tab.projectId : undefined
  if (projectId) void get().loadModels(projectId)
  if (tab.kind === 'chat') loadStarts(get, tab.projectId)
  if (tab.kind === 'files') loadRepoFiles(get, tab.projectId)
}

/** Reads what a repo's Files tab shows. The changes only mark files in the list, so a folder without git has none. */
function loadRepoFiles(get: () => LoomState, projectId: string): void {
  const scope: CompareScope = { kind: 'project', id: projectId }
  void get().loadFiles(scope)
  void get().loadChanges(scope)
  void get().loadRepo(projectId, true)
  reloadUnedited(get, filesKey(projectId))
}

/** What an empty chat offers to start from. The skills come with the models; outside chats never connect to another machine. */
function loadStarts(get: () => LoomState, projectId: string): void {
  const { hostStates, outsideSessions, loadSkills, loadOutsideSessions } = get()
  void loadSkills(projectId)
  const listed = outsideSessions[projectId]?.status === 'ok'
  if (!listed && readable(projectById(get(), projectId)?.hostId ?? null, hostStates)) void loadOutsideSessions(projectId)
}

/** Reads the list a job's Work pane shows, unless it has it; a general chat has no Work pane. */
function loadWorkList(get: () => LoomState, jobId: string): void {
  const state = get()
  const job = state.jobs[jobId]
  if (!job || !state.workPaneOpen || state.generalProjects.some((project) => project.id === job.projectId)) return
  const scope = jobScope(job)
  const key = compareKey(scope)
  const filesPane = state.workSelection[jobId]?.pane === 'files'
  const view = filesPane ? state.files[key] : state.changes[key]
  if (view && view.status !== 'error') {
    openFirstChange(get, jobId)
    return
  }
  void (filesPane ? state.loadFiles(scope) : state.loadChanges(scope))
}

/** Shows the first change still to look at, unless a file was picked already. */
function openFirstChange(get: () => LoomState, jobId: string): void {
  const { jobs, workPaneOpen, workSelection, changes, selectWorkFile } = get()
  const job = jobs[jobId]
  const { pane, path } = workSelection[jobId] ?? NO_SELECTION
  if (!job || !workPaneOpen || pane !== 'changes' || path !== null) return
  const key = compareKey(jobScope(job))
  const view = changes[key]
  if (view?.status !== 'ready') return
  const marks = useViewed.getState().folders[key] ?? NO_MARKS
  const first = view.files.find((file) => !isViewed(marks, file)) ?? view.files[0]
  if (first) void selectWorkFile(jobId, first.path, first.oldPath)
}

/** The machine a job's or project's folder lives on; null on this computer. */
export function scopeHostId(
  state: Pick<LoomState, 'jobs' | 'projects' | 'generalProjects'>,
  scope: CompareScope,
): string | null {
  const projectId = scope.kind === 'project' ? scope.id : state.jobs[scope.id]?.projectId
  return projectById(state, projectId)?.hostId ?? null
}

/** A project by id, general chats' hidden ones included. */
export function projectById(
  state: Pick<LoomState, 'projects' | 'generalProjects'>,
  projectId: string | null | undefined,
): Project | undefined {
  if (!projectId) return undefined
  return (
    state.projects.find((project) => project.id === projectId) ??
    state.generalProjects.find((project) => project.id === projectId)
  )
}

/** The workspace the next general chat runs in (null: Loom's own folder). */
function generalRootOf(state: LoomState): string | null {
  return state.generalRootId === undefined ? defaultGeneralRoot(state.roots, state.hosts, state.hostStates) : state.generalRootId
}

/** Checks the Claude login of the machine a scope lives on, the first time one of its jobs or projects opens. */
function checkHostAuthOnce(get: () => LoomState, scope: CompareScope | null): void {
  const hostId = scope ? scopeHostId(get(), scope) : null
  if (hostId && !get().auths[hostId]) void get().checkHostAuth(hostId)
}

/** The latest read per Work pane key: an earlier one that ends later is dropped. */
const latestRead = new Map<string, number>()

function startRead(key: string): () => boolean {
  const id = (latestRead.get(key) ?? 0) + 1
  latestRead.set(key, id)
  return () => latestRead.get(key) === id
}

/**
 * Reads both sides of the diff under `key`. Dropped when its tab closed, another file was picked or a newer read
 * started meanwhile, or when you typed since. Unchanged text keeps its `version`, so the editor keeps its place.
 */
async function readCompare(set: Setter, get: () => LoomState, key: string, scope: CompareScope, change: ChangeRef) {
  const started = get().compares[key]
  const isLatest = startRead(key)
  let file: CompareFile
  try {
    file = toCompareFile(change, await api().compare.read(scope, change.path, change.oldPath), 0)
  } catch (error) {
    file = { ...change, status: 'error', message: errorText(error) }
  }
  const current = get().compares[key]
  if (!isLatest() || current?.path !== change.path) return
  if (current.status === 'ready') {
    if (started?.status === 'ready' && started.text !== current.text) return
    if (file.status === 'ready') {
      const same =
        file.before === current.before && file.text === current.text && (file.mtimeMs === null) === (current.mtimeMs === null)
      file = { ...file, version: same ? current.version : current.version + 1 }
    }
  }
  putCompare(set, key, file)
}

/** Reads the file under `key` from disk; dropped, or keeping its place, as `readCompare` does. */
async function readFile(set: Setter, get: () => LoomState, key: string, scope: CompareScope, path: string) {
  const started = get().openFiles[key]
  const isLatest = startRead(key)
  let file: OpenFile
  try {
    file = fromDisk(path, await api().files.read(scope, path), 0)
  } catch (error) {
    file = { path, status: 'error', message: errorText(error) }
  }
  const current = get().openFiles[key]
  if (!isLatest() || current?.path !== path) return
  if (current.status === 'text') {
    if (started?.status === 'text' && started.text !== current.text) return
    if (file.status === 'text') file = { ...file, version: file.text === current.text ? current.version : current.version + 1 }
  }
  putFile(set, key, file)
}

function fromDisk(path: string, content: FileContent, version: number): OpenFile {
  if (content.kind === 'text') {
    return { path, status: 'text', text: content.text, saved: content.text, mtimeMs: content.mtimeMs, version, conflict: false }
  }
  return content.kind === 'binary' ? { path, status: 'binary' } : { path, status: 'too-large', size: content.size }
}

/** The day's standup job, saved so a restart shows its post instead of running the skill again. */
function savedStandup(): SavedStandup | null {
  try {
    const value = JSON.parse(readStored(STANDUP_KEY) ?? 'null') as unknown
    if (typeof value !== 'object' || value === null) return null
    const { date, jobId, posted } = value as Record<string, unknown>
    if (typeof date !== 'string' || typeof jobId !== 'string') return null
    return typeof posted === 'string' ? { date, jobId, posted } : { date, jobId }
  } catch {
    return null
  }
}

/** The link to today's posted standup; a day is posted at most once. */
function postedToday(): string | null {
  const saved = savedStandup()
  return saved?.date === localDay() ? (saved.posted ?? null) : null
}

function saveStandup(entry: SavedStandup): void {
  writeStored(STANDUP_KEY, JSON.stringify(entry))
}

/** After a post request: the reply's Slack link, else the skill's answer saying why it didn't post. */
async function loadPostResult(set: Setter, jobId: string): Promise<void> {
  // The standup may have been written again meanwhile, by another job.
  const put = (standupPost: StandupPost) => set((state) => (state.standupJobId === jobId ? { standupPost } : {}))
  try {
    const reply = lastReply(await api().jobs.transcript(jobId)) ?? ''
    const link = postedLink(reply)
    if (!link) return put({ status: 'not-posted', message: notPostedReason(reply) })
    put({ status: 'posted', link })
    const saved = savedStandup()
    if (saved?.jobId === jobId) saveStandup({ ...saved, posted: link })
  } catch (error) {
    put({ status: 'not-posted', message: errorText(error) })
  }
}

/** Today as `YYYY-MM-DD`, local time. */
function localDay(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Reads the standup job's transcript and shows its post; a failed read leaves the last draft. */
async function loadStandupDraft(set: Setter, jobId: string): Promise<void> {
  try {
    const draft = standupDraft(await api().jobs.transcript(jobId))
    if (draft !== null) set((state) => (state.standupJobId === jobId ? { standupDraft: draft } : {}))
  } catch {
    // The Open link still shows the conversation.
  }
}

function turnEnded(before: Job['status'], after: Job['status']): boolean {
  const working = (status: Job['status']) => status === 'running' || status === 'needs-approval'
  return working(before) && !working(after)
}

export function cardPrompt(card: JiraCard): string {
  return [
    `Work on Jira card ${card.key}: ${card.summary}`,
    `Status: ${card.status}${card.type ? ` · ${card.type}` : ''}${card.priority ? ` · ${card.priority} priority` : ''}`,
    card.url,
    '',
    'Read the full card (description, acceptance criteria, comments) with the Jira tools first, then plan the work with me before changing anything.',
  ].join('\n')
}

/** Union by sequence number, so an entry seen both live and in a load shows once. */
export function mergeEntries(a: TranscriptEntry[], b: TranscriptEntry[]): TranscriptEntry[] {
  // A live entry is almost always the newest: nothing to match or sort.
  if (b.length === 1 && (a.length === 0 || a[a.length - 1]!.seq < b[0]!.seq)) return [...a, b[0]!]
  const bySeq = new Map<number, TranscriptEntry>()
  for (const entry of [...a, ...b]) bySeq.set(entry.seq, entry)
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq)
}

/** Clears a job's Work pane file, asking first when it has unsaved edits; false when you keep them. */
function dropWorkFile(set: Setter, get: () => LoomState, jobId: string): boolean {
  const key = workKey(jobId)
  const unsaved = isDirty(get().compares[key]) || isOpenFileDirty(get().openFiles[key])
  if (unsaved && !window.confirm(REPLACE_UNSAVED)) return false
  set((state) => ({ compares: withoutKey(state.compares, key), openFiles: withoutKey(state.openFiles, key) }))
  return true
}

/** Main numbers entries from 1; this one stands in for a conversation that couldn't be read. */
const LOAD_FAILED_SEQ = -1

/**
 * Loads a job's conversation once; an empty list marks it loading, so live events start collecting now. A failure
 * shows in the conversation, and opening the job again retries.
 */
async function loadTranscript(set: Setter, get: () => LoomState, jobId: string): Promise<void> {
  const loaded = get().transcripts[jobId]
  if (loaded && !loaded.some((entry) => entry.seq === LOAD_FAILED_SEQ)) return
  const live = (loaded ?? []).filter((entry) => entry.seq !== LOAD_FAILED_SEQ)
  set((state) => ({
    transcripts: { ...state.transcripts, [jobId]: live },
    loadingTranscripts: { ...state.loadingTranscripts, [jobId]: true },
  }))
  let entries: TranscriptEntry[]
  try {
    entries = await api().jobs.transcript(jobId)
  } catch (error) {
    const message = `Couldn't load this conversation: ${errorText(error)}\nOpen the job again to retry.`
    entries = [{ seq: LOAD_FAILED_SEQ, item: { kind: 'error', message } }]
  }
  set((state) => {
    const loadingTranscripts = withoutKey(state.loadingTranscripts, jobId)
    const current = state.transcripts[jobId]
    // Deleted meanwhile.
    if (!current) return { loadingTranscripts }
    return { loadingTranscripts, transcripts: { ...state.transcripts, [jobId]: mergeEntries(entries, current) } }
  })
}

/** Whether you see how a job ends as it does: the window has focus and shows its tab or its Watch tile. */
function isWatching(state: LoomState, jobId: string): boolean {
  if (state.homeOpen || !globalThis.document?.hasFocus()) return false
  if (state.activeTab !== 'watch') return state.activeJobId === jobId
  return shownInWatch(state).includes(jobId)
}

/** The jobs Watch shows: your picks, else its own. */
function shownInWatch(state: LoomState): string[] {
  const candidates = watchCandidates(Object.values(state.jobs), visibleIds(state))
  return watchedJobs(state.watched, candidates, state.jobs).map((job) => job.id)
}

function putWatched(set: Setter, watched: string[]): void {
  writeStored(WATCH_KEY, JSON.stringify(watched))
  set(() => ({ watched }))
}

/** Loads the conversations of jobs that came into Watch and were never opened. */
function loadNewInWatch(set: Setter, get: () => LoomState): void {
  const state = get()
  if (!state.tabs.some((tab) => tab.kind === 'watch')) return
  for (const id of shownInWatch(state)) if (!state.transcripts[id]) void loadTranscript(set, get, id)
}

/** Clears the unread mark of the job on screen; main's `job` event shows it. */
function markRead(get: () => LoomState): void {
  const state = get()
  const job = !state.homeOpen && state.activeJobId ? state.jobs[state.activeJobId] : undefined
  if (job?.unread) void api().jobs.markRead(job.id)
}

/** Projects whose jobs show: your repos and general chats' folders. */
export function visibleIds(state: Pick<LoomState, 'projects' | 'generalProjects'>): Set<string> {
  return new Set([...state.projects, ...state.generalProjects].map((project) => project.id))
}

function readWatched(): string[] {
  try {
    const value: unknown = JSON.parse(readStored(WATCH_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(-WATCH_MAX) : []
  } catch {
    return []
  }
}

/** Moves a card a job was just started for to In progress; what went wrong shows on the card. */
async function moveToInProgress(set: Setter, get: () => LoomState, key: string): Promise<void> {
  try {
    await api().jira.moveToInProgress(key)
    // Shown in its new list now; a refresh already running would otherwise skip ours.
    set((state) => ({ jiraCards: movedToInProgress(state.jiraCards, key) }))
    await get().loadJiraCards(true)
  } catch (error) {
    const problem = `Started, but couldn't move it to In Progress: ${errorText(error)}`
    set((state) => ({ cardErrors: { ...state.cardErrors, [key]: problem } }))
  }
}
