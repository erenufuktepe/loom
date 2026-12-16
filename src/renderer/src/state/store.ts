import { lastReply, standupDraft } from './standupDraft'
import { notPostedReason, postedLink } from './standupFormat'
import { create } from 'zustand'
import { branchName } from '@shared/branchName'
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
  HostState,
  Job,
  JobActivity,
  JiraCard,
  JiraStatus,
  LoomEvent,
  ModelOption,
  PermissionDecision,
  PermissionRequest,
  Project,
  ProjectLists,
  ProjectRoot,
  RemoteFolder,
  RepoInfo,
  SkillInfo,
  TranscriptEntry,
} from '@shared/models'
import { costVisibleFor, errorText, type AuthView } from './hosts'
import { compareKey, isDirty, toCompareFile, type ChangeRef, type CompareFile } from './compare'
import { closeTabs, closesWithProject, latestJobId, newChatProjectId, openTab, pinTab, sameScope, tabKey, tabScope, type EditorTab } from './editors'
import { hostsToDropOnLeave } from './picker'
import { defaultGeneralRoot } from './general'
import { dropAction, withCardIn, type BoardColumn } from './board'
import { jobOfWorkKey, keyKept, NO_SELECTION, workKey, type WorkSelection } from './workspace'
import { toggleWatched, watchCandidates, watchedJobs } from './watch'
import { readable } from './repos'
import { jobForCard } from './home'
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
type RepoView = { status: 'loading' } | { status: 'ready'; repo: RepoInfo | null }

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
  | { path: string; status: 'text'; text: string; saved: string; mtimeMs: number; version: number; conflict: boolean }
  | { path: string; status: 'binary' }
  | { path: string; status: 'too-large'; size: number }
  | { path: string; status: 'error'; message: string }

export type SideView = 'jobs' | 'explorer' | 'scm'
export type DiffLayout = 'split' | 'inline'
/** `home`: the sidebar and Home screen; `classic`: VS Code's activity bar, side bars and status bar. */
export type Layout = 'home' | 'classic'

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
  hosts: Host[]
  hostStates: Record<string, HostState>
  coder: CoderStatus | null
  /** The Coder workspaces offered by the location picker; loaded when it opens. */
  coderWorkspaces: CoderWorkspacesView
  /** Hosts the location picker added during this visit; the ones left without projects go when it's left. */
  pickerHosts: string[]
  projects: Project[]
  /** Linked folders: every git repo directly inside is a project. */
  roots: ProjectRoot[]
  /** Hidden projects general chats run in; their jobs show like any other. */
  generalProjects: Project[]
  /** Where the next general chat runs: a linked folder's id, null for Loom's own folder, undefined to pick for you. */
  generalRootId: string | null | undefined
  jobs: Record<string, Job>
  transcripts: Record<string, TranscriptEntry[]>
  streaming: Record<string, string>
  /** What each running job is doing now; absent between turns. */
  activities: Record<string, JobActivity>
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
  /** Open file tabs by `tabKey`. */
  openFiles: Record<string, OpenFile>
  /** Each job workspace's Work pane: changes or files, and the file shown (kept under `workKey(jobId)`). */
  workSelection: Record<string, WorkSelection>
  /** Whether job workspaces show the Work pane beside the conversation. */
  workPaneOpen: boolean
  /** Jobs picked for Watch (at most four, oldest first); empty: Watch picks for you. */
  watched: string[]
  /** Open diff tabs by `tabKey`. */
  compares: Record<string, CompareFile>
  tabs: EditorTab[]
  activeTab: string | null
  /** The job the side bar's Explorer and Source Control show; else `activeProjectId`. */
  activeJobId: string | null
  activeProjectId: string | null
  sideView: SideView
  sideBarOpen: boolean
  rightPanelOpen: boolean
  diffLayout: DiffLayout
  /** The job workspace's Work pane's own diff layout: it is narrower, so inline by default. */
  workDiffLayout: DiffLayout
  newJobProjectId: string | null
  newJobDraft: JobDraft | null
  jira: JiraStatus | null
  jiraCards: JiraCardsView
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
  /** Write update is creating the /scrum:daily job. */
  standupStarting: boolean
  /** The last /scrum:daily job Write update started; it runs without a tab. */
  standupJobId: string | null
  /** The post from that job's last reply. */
  standupDraft: string | null
  /** Each repo's Claude Code sessions that Loom didn't start, for the empty chat's picker; loaded on request. */
  outsideSessions: Record<string, OutsideSessions>
  /** Posting the draft in today's standup thread (through the skill), and how it went. */
  standupPost: StandupPost | null
  layout: Layout
  /** Home shows in place of the editor area (home layout only); opening any tab hides it. */
  homeOpen: boolean

  init(): Promise<void>
  checkAuth(): Promise<void>
  loadHosts(): Promise<void>
  checkHostAuth(hostId: string): Promise<void>
  startHost(hostId: string): Promise<void>
  removeHost(hostId: string): Promise<void>
  /** Adds a Coder workspace to Loom (or returns the one already there). */
  addHost(workspace: string, agent: string | null): Promise<Host>
  /** `addHost` for the location picker, which removes the host again if it's left without adding anything there. */
  addPickerHost(workspace: string, agent: string | null): Promise<Host>
  /** Something was added on this host: leaving the picker keeps it. */
  keepPickerHost(hostId: string): void
  /** Back, close or switch away: removes the hosts this visit added that still hold nothing. */
  leavePicker(): void
  /** Opens the tab that asks where to add a project or link a folder: this computer or a Coder workspace. */
  showLocationPicker(mode: 'project' | 'root'): void
  /** Re-reads the Coder CLI's login state and, when logged in, its workspaces. */
  loadCoderWorkspaces(): Promise<void>
  bypassAuth(): void
  /** Adds a folder on a workspace, or with no target one picked on this computer; false when nothing was added. */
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
  /** Opens a diff tab, as a preview unless `keep`. */
  openCompare(scope: CompareScope, change: ChangeRef, keep?: boolean): Promise<void>
  editCompare(key: string, text: string): void
  saveCompare(key: string): Promise<void>
  /** Reads both sides again, dropping unsaved edits. */
  reloadCompare(key: string): Promise<void>
  /** Makes a project the current one for Explorer and Source Control, keeping the side bar view. */
  selectProject(projectId: string): void
  /** Opens a repo's latest conversation, or an empty chat when it has none. */
  openProjectChat(projectId: string): void
  /** Opens an empty chat for a repo (the + buttons); with no repo given, the current one. */
  newChat(projectId: string | null): void
  /** Opens a new general chat (New job): it runs above your repos and can start jobs in them. */
  newGeneralChat(): void
  setGeneralRoot(rootId: string | null): void
  startGeneralChat(text: string): Promise<void>
  /** Turns a repo's empty chat into a job with its first message; rejects (keeping the tab) when that fails. */
  startChat(projectId: string, text: string): Promise<void>
  /** Shows a project in the side bar's Source Control, with no job chosen. */
  openProject(projectId: string): void
  loadFiles(scope: CompareScope): Promise<void>
  /** Opens a file tab, as a preview unless `keep`. */
  openFile(scope: CompareScope, path: string, keep?: boolean): Promise<void>
  toggleWorkPane(): void
  /** Switches a job workspace's Work pane to its changes or its files, loading the list. */
  showWorkPane(jobId: string, pane: WorkSelection['pane']): void
  /** Shows a file in a job workspace's Work pane: its diff (changes) or the file itself (files). */
  selectWorkFile(jobId: string, path: string, oldPath: string | null): Promise<void>
  editFile(key: string, text: string): void
  saveFile(key: string): Promise<void>
  /** Re-reads the file from disk, dropping unsaved edits. */
  reloadFile(key: string): Promise<void>
  openFolder(jobId: string): Promise<void>
  openJob(jobId: string): Promise<void>
  activateTab(key: string): void
  /** Keeps a preview tab open. */
  pinTab(key: string): void
  /** Closes a tab; one with unsaved edits asks first. */
  closeTab(key: string): void
  /** Shows a side bar view; `toggle` hides the side bar when that view is already showing. */
  setSideView(view: SideView, toggle?: boolean): void
  toggleSideBar(): void
  toggleRightPanel(): void
  setDiffLayout(layout: DiffLayout): void
  setWorkDiffLayout(layout: DiffLayout): void
  /** Switches between the home and classic layouts; remembered across restarts. */
  setLayout(layout: Layout): void
  showHome(): void
  /** Opens the Jira board: your cards in a column per status. */
  showBoard(): void
  /** Opens Watch: several jobs side by side, live. */
  showWatch(): void
  /** Opens Repos: your repos by machine, and their chats started outside Loom. */
  showRepos(): void
  /** Reads the branch and changed files of every repo Loom can read now (never connecting to a workspace). */
  refreshRepos(): void
  toggleWatch(jobId: string): void
  /** Drops a card on a board column: Start working, or the workflow step into that status (see `dropAction`). */
  moveCard(card: JiraCard, column: BoardColumn): Promise<void>
  showNewJob(projectId: string | null, draft?: JobDraft): void
  /**
   * Creates a job and opens it. `moveCard`: its Jira card (`input.jiraKey`) is in To do, so it moves to In progress
   * once the job exists; a failed move shows on the card.
   */
  createJob(input: Parameters<typeof window.loom.jobs.create>[0], moveCard?: boolean): Promise<void>
  send(jobId: string, text: string): Promise<void>
  stop(jobId: string): Promise<void>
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

const DIFF_LAYOUT_KEY = 'loom.diffLayout'
const WORK_PANE_KEY = 'loom.workPane'
const WATCH_KEY = 'loom.watch'
const WORK_DIFF_LAYOUT_KEY = 'loom.workDiffLayout'
const LAYOUT_KEY = 'loom.layout'

const DEFAULT_CHOICES: ChatChoices = { model: null, effort: null, mode: 'auto' }

/** Explorer and Source Control's folder: a job's worktree, the project folder for a job without one, or a project. */
export function workScope(state: Pick<LoomState, 'activeJobId' | 'activeProjectId' | 'jobs'>): CompareScope | null {
  const job = state.activeJobId ? state.jobs[state.activeJobId] : undefined
  if (job) return jobScope(job)
  return state.activeProjectId ? { kind: 'project', id: state.activeProjectId } : null
}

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
  hosts: [],
  hostStates: {},
  coder: null,
  coderWorkspaces: { status: 'idle' },
  pickerHosts: [],
  projects: [],
  roots: [],
  generalProjects: [],
  generalRootId: undefined,
  jobs: {},
  transcripts: {},
  streaming: {},
  activities: {},
  suggestions: {},
  permissions: {},
  skills: {},
  models: {},
  repos: {},
  changes: {},
  files: {},
  openFiles: {},
  workSelection: {},
  workPaneOpen: globalThis.localStorage?.getItem(WORK_PANE_KEY) !== 'closed',
  watched: readWatched(),
  compares: {},
  tabs: [],
  activeTab: null,
  activeJobId: null,
  activeProjectId: null,
  sideView: 'jobs',
  sideBarOpen: true,
  rightPanelOpen: true,
  // Absent in unit tests, which import the store's helpers.
  diffLayout: globalThis.localStorage?.getItem(DIFF_LAYOUT_KEY) === 'inline' ? 'inline' : 'split',
  workDiffLayout: globalThis.localStorage?.getItem(WORK_DIFF_LAYOUT_KEY) === 'split' ? 'split' : 'inline',
  newJobProjectId: null,
  newJobDraft: null,
  jira: null,
  jiraCards: { status: 'idle' },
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
  standupStarting: false,
  standupJobId: null,
  standupDraft: null,
  standupPost: null,
  outsideSessions: {},
  layout: globalThis.localStorage?.getItem(LAYOUT_KEY) === 'classic' ? 'classic' : 'home',
  homeOpen: true,

  async init() {
    api().onEvent((event) => get().apply(event))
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
    void get().loadPullRequests()
    if (standupShowing(get())) void get().ensureStandup()
    void get().loadHosts()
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
    const auth = await api().auth.check()
    set((state) => ({ auth, auths: { ...state.auths, local: auth } }))
  },

  async loadHosts() {
    const [{ hosts, states }, coder] = await Promise.all([api().hosts.list(), api().coder.status()])
    set({ hosts, coder, hostStates: Object.fromEntries(states.map((state) => [state.hostId, state])) })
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
    const host = await api().hosts.add({ workspace, agent })
    set((state) => {
      if (state.hosts.some((known) => known.id === host.id)) return {}
      return { hosts: [...state.hosts, host].sort((a, b) => a.label.localeCompare(b.label)) }
    })
    return host
  },

  async addPickerHost(workspace, agent) {
    const known = new Set(get().hosts.map((host) => host.id))
    const host = await get().addHost(workspace, agent)
    if (!known.has(host.id)) set((state) => ({ pickerHosts: [...state.pickerHosts, host.id] }))
    return host
  },

  keepPickerHost(hostId) {
    set((state) => ({ pickerHosts: state.pickerHosts.filter((id) => id !== hostId) }))
  },

  leavePicker() {
    const { pickerHosts, projects, roots } = get()
    if (pickerHosts.length === 0) return
    set({ pickerHosts: [] })
    // Main refuses a host that holds projects, so a race with a late add can't remove a used one.
    for (const hostId of hostsToDropOnLeave(pickerHosts, projects, roots)) void get().removeHost(hostId).catch(() => undefined)
  },

  showLocationPicker(mode) {
    showTab(set, get, { kind: 'location-picker', mode })
    if (get().coderWorkspaces.status !== 'loading') void get().loadCoderWorkspaces()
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
    await api().projects.remove(projectId)
    putProjectLists(set, await api().projects.list())
  },

  async linkRoot(target) {
    // The main process sends the new lists as a `projects` event.
    return (await api().projects.linkRoot(target)) !== null
  },

  async unlinkRoot(rootId) {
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
    if (current?.status === 'loading' || (current && !fresh)) return
    set((state) => ({ repos: { ...state.repos, [projectId]: { status: 'loading' } } }))
    // A folder git can't read is treated like one without git: no worktree option.
    const repo = await api()
      .projects.repo(projectId)
      .catch(() => null)
    set((state) => ({ repos: { ...state.repos, [projectId]: { status: 'ready', repo } } }))
  },

  async loadChanges(scope) {
    const key = compareKey(scope)
    const current = get().changes[key]
    if (current?.status === 'loading') return
    const files = current?.status === 'ready' ? current.files : undefined
    const put = (view: ChangesView) => set((state) => ({ changes: { ...state.changes, [key]: view } }))
    put({ status: 'loading', files })
    try {
      put({ status: 'ready', files: await (scope.kind === 'job' ? api().jobs.changes(scope.id) : api().projects.changes(scope.id)) })
    } catch (error) {
      put({ status: 'error', message: messageOf(error) })
      return
    }
    // Open diffs show the latest version too, unless that would drop unsaved edits.
    const keys = get()
      .tabs.filter((tab) => tab.kind === 'diff' && sameScope(tab.scope, scope))
      .map(tabKey)
    for (const [jobId, selection] of Object.entries(get().workSelection)) {
      const job = get().jobs[jobId]
      if (job && selection.pane === 'changes' && sameScope(jobScope(job), scope)) keys.push(workKey(jobId))
    }
    for (const key of keys) {
      const file = get().compares[key]
      if (file && file.status !== 'loading' && !isDirty(file)) void get().reloadCompare(key)
    }
  },

  async openCompare(scope, change, keep = false) {
    const tab: EditorTab = { kind: 'diff', scope, ...change, preview: !keep }
    const key = tabKey(tab)
    showTab(set, get, tab)
    const current = get().compares[key]
    if (current && current.status !== 'error') return
    putCompare(set, key, { ...change, status: 'loading' })
    await readCompare(set, key, scope, change, 0)
  },

  editCompare(key, text) {
    const file = get().compares[key]
    if (file?.status !== 'ready') return
    putCompare(set, key, { ...file, text })
    get().pinTab(key)
  },

  async saveCompare(key) {
    const file = get().compares[key]
    const scope = scopeOfTab(get(), key)
    if (!scope || file?.status !== 'ready' || file.mtimeMs === null || !isDirty(file)) return
    const result = await api().compare.save(scope, file.path, file.text, file.mtimeMs)
    const latest = get().compares[key]
    if (latest?.status !== 'ready') return
    putCompare(
      set,
      key,
      result.ok ? { ...latest, saved: file.text, mtimeMs: result.mtimeMs, conflict: false } : { ...latest, conflict: true },
    )
    // The change list's line counts now include the saved edit.
    if (result.ok) void get().loadChanges(scope)
  },

  async reloadCompare(key) {
    const file = get().compares[key]
    const scope = scopeOfTab(get(), key)
    if (!file || !scope) return
    const change = { path: file.path, oldPath: file.oldPath }
    await readCompare(set, key, scope, change, file.status === 'ready' ? file.version + 1 : 0)
  },

  selectProject(projectId) {
    set({ activeProjectId: projectId, activeJobId: null })
    loadSideBar(get, true)
    checkHostAuthOnce(get, { kind: 'project', id: projectId })
  },

  newChat(projectId) {
    const target = projectId ?? newChatProjectId(get())
    if (!target) return
    get().selectProject(target)
    showTab(set, get, { kind: 'chat', projectId: target })
  },

  newGeneralChat() {
    set((state) => ({ generalRootId: undefined, draftChoices: state.chatChoices, draftTouched: false }))
    showTab(set, get, { kind: 'general' })
  },

  setGeneralRoot(rootId) {
    set({ generalRootId: rootId })
  },

  async startGeneralChat(text) {
    const state = get()
    const projectId = await api().general.project(generalRootOf(state))
    const job = await api().jobs.create({ projectId, kind: 'chat', prompt: text, ...get().draftChoices })
    set((current) => {
      const closed = closeTabs(current.tabs, current.activeTab, (tab) => tab.kind === 'general')
      return {
        jobs: { ...current.jobs, [job.id]: job },
        tabs: closed.tabs,
        activeTab: closed.active,
        ...remembered({ ...current, draftTouched: false }, job),
      }
    })
    await get().openJob(job.id)
  },

  openProjectChat(projectId) {
    get().selectProject(projectId)
    const latest = latestJobId(Object.values(get().jobs), projectId)
    if (latest) void get().openJob(latest)
    else showTab(set, get, { kind: 'chat', projectId })
  },

  async startChat(projectId, text) {
    const job = await api().jobs.create({ projectId, kind: 'chat', prompt: text, ...get().draftChoices })
    set((state) => {
      const closed = closeTabs(state.tabs, state.activeTab, (tab) => tab.kind === 'chat' && tab.projectId === projectId)
      return {
        jobs: { ...state.jobs, [job.id]: job },
        tabs: closed.tabs,
        activeTab: closed.active,
        ...remembered({ ...state, draftTouched: false }, job),
      }
    })
    await get().openJob(job.id)
  },

  openProject(projectId) {
    set({ activeProjectId: projectId, activeJobId: null, sideView: 'scm', sideBarOpen: true })
    loadSideBar(get, true)
    checkHostAuthOnce(get, { kind: 'project', id: projectId })
  },

  async loadFiles(scope) {
    const key = compareKey(scope)
    const current = get().files[key]
    if (current?.status === 'loading') return
    const list = current?.status === 'ready' ? current.list : undefined
    const put = (view: FilesView) => set((state) => ({ files: { ...state.files, [key]: view } }))
    put({ status: 'loading', list })
    try {
      put({ status: 'ready', list: await api().files.list(scope) })
    } catch (error) {
      put({ status: 'error', message: messageOf(error) })
    }
  },

  async openFile(scope, path, keep = false) {
    const tab: EditorTab = { kind: 'file', scope, path, preview: !keep }
    const key = tabKey(tab)
    showTab(set, get, tab)
    const current = get().openFiles[key]
    if (current && current.status !== 'error') return
    putFile(set, key, { path, status: 'loading' })
    try {
      putFile(set, key, fromDisk(path, await api().files.read(scope, path), 0))
    } catch (error) {
      putFile(set, key, { path, status: 'error', message: messageOf(error) })
    }
  },

  toggleWorkPane() {
    const workPaneOpen = !get().workPaneOpen
    globalThis.localStorage?.setItem(WORK_PANE_KEY, workPaneOpen ? 'open' : 'closed')
    set({ workPaneOpen })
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
  },

  async selectWorkFile(jobId, path, oldPath) {
    const job = get().jobs[jobId]
    if (!job) return
    const current = get().workSelection[jobId] ?? NO_SELECTION
    if (current.path === path) return
    if (!dropWorkFile(set, get, jobId)) return
    set((state) => ({ workSelection: { ...state.workSelection, [jobId]: { ...current, path, oldPath } } }))
    const key = workKey(jobId)
    const scope = jobScope(job)
    if (current.pane === 'changes') {
      putCompare(set, key, { path, oldPath, status: 'loading' })
      await readCompare(set, key, scope, { path, oldPath }, 0)
      return
    }
    putFile(set, key, { path, status: 'loading' })
    try {
      putFile(set, key, fromDisk(path, await api().files.read(scope, path), 0))
    } catch (error) {
      putFile(set, key, { path, status: 'error', message: messageOf(error) })
    }
  },

  editFile(key, text) {
    const file = get().openFiles[key]
    if (file?.status !== 'text') return
    putFile(set, key, { ...file, text })
    get().pinTab(key)
  },

  async saveFile(key) {
    const file = get().openFiles[key]
    const scope = scopeOfTab(get(), key)
    if (!scope || file?.status !== 'text' || file.text === file.saved) return
    const result = await api().files.write(scope, file.path, file.text, file.mtimeMs)
    const latest = get().openFiles[key]
    if (latest?.status !== 'text') return
    putFile(
      set,
      key,
      result.ok ? { ...latest, saved: file.text, mtimeMs: result.mtimeMs, conflict: false } : { ...latest, conflict: true },
    )
    if (result.ok && get().changes[compareKey(scope)]) void get().loadChanges(scope)
  },

  async reloadFile(key) {
    const file = get().openFiles[key]
    const scope = scopeOfTab(get(), key)
    if (!file || !scope) return
    const version = file.status === 'text' ? file.version + 1 : 0
    try {
      putFile(set, key, fromDisk(file.path, await api().files.read(scope, file.path), version))
    } catch (error) {
      putFile(set, key, { path: file.path, status: 'error', message: messageOf(error) })
    }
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
      put({ status: 'error', message: messageOf(error) })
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
    await loadTranscript(set, get, jobId)
  },

  activateTab(key) {
    const tab = get().tabs.find((open) => tabKey(open) === key)
    if (tab) showTab(set, get, tab)
  },

  pinTab(key) {
    set((state) => ({ tabs: pinTab(state.tabs, key) }))
  },

  closeTab(key) {
    if (key.startsWith('location-picker:')) get().leavePicker()
    // A job tab takes its Work pane's open file with it.
    const work = key.startsWith('job:') ? workKey(key.slice('job:'.length)) : null
    const dirty = (k: string | null) => k !== null && (isDirty(get().compares[k]) || isOpenFileDirty(get().openFiles[k]))
    if ((dirty(key) || dirty(work)) && !window.confirm('This file has unsaved changes. Close it anyway and lose them?')) return
    set((state) => {
      const closed = closeTabs(state.tabs, state.activeTab, (tab) => tabKey(tab) === key)
      const gone = (entry: [string, unknown]) => entry[0] !== key && entry[0] !== work
      const openFiles = Object.fromEntries(Object.entries(state.openFiles).filter(gone))
      const compares = Object.fromEntries(Object.entries(state.compares).filter(gone))
      return { tabs: closed.tabs, activeTab: closed.active, openFiles, compares }
    })
    const next = get().activeTab
    if (next) get().activateTab(next)
    else set({ homeOpen: true })
  },

  setSideView(view, toggle = false) {
    const { sideView, sideBarOpen } = get()
    if (toggle && view === sideView && sideBarOpen) return set({ sideBarOpen: false })
    set({ sideView: view, sideBarOpen: true })
    loadSideBar(get, false)
  },

  toggleSideBar() {
    set((state) => ({ sideBarOpen: !state.sideBarOpen }))
    loadSideBar(get, false)
  },

  toggleRightPanel() {
    set((state) => ({ rightPanelOpen: !state.rightPanelOpen }))
    if (get().rightPanelOpen) void get().ensureStandup()
  },

  setWorkDiffLayout(layout) {
    globalThis.localStorage?.setItem(WORK_DIFF_LAYOUT_KEY, layout)
    set({ workDiffLayout: layout })
  },

  setDiffLayout(layout) {
    localStorage.setItem(DIFF_LAYOUT_KEY, layout)
    set({ diffLayout: layout })
  },

  setLayout(layout) {
    globalThis.localStorage?.setItem(LAYOUT_KEY, layout)
    set((state) => ({ layout, homeOpen: layout === 'home' && (state.homeOpen || state.activeTab === null) }))
    if (standupShowing(get())) void get().ensureStandup()
  },

  showHome() {
    set({ homeOpen: true })
    void get().ensureStandup()
  },

  showRepos() {
    showTab(set, get, { kind: 'repos' })
    get().refreshRepos()
  },

  refreshRepos() {
    const { projects, hostStates } = get()
    for (const project of projects) if (readable(project.hostId, hostStates)) void get().loadRepo(project.id, true)
  },

  showWatch() {
    showTab(set, get, { kind: 'watch' })
    const state = get()
    for (const job of watchedJobs(state.watched, watchCandidates(Object.values(state.jobs), visibleIds(state)), state.jobs)) {
      void loadTranscript(set, get, job.id)
    }
  },

  toggleWatch(jobId) {
    const state = get()
    // With nothing picked Watch shows its own picks, so the first toggle starts from those.
    const current = state.watched.length
      ? state.watched
      : watchedJobs([], watchCandidates(Object.values(state.jobs), visibleIds(state)), state.jobs).map((job) => job.id)
    const watched = toggleWatched(current, jobId)
    globalThis.localStorage?.setItem(WATCH_KEY, JSON.stringify(watched))
    set({ watched })
    if (watched.includes(jobId)) void loadTranscript(set, get, jobId)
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

  async send(jobId, text) {
    await api().jobs.send(jobId, text)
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
    set((state) => {
      const current = state.jobs[job.id]
      return current && current.updatedAt > job.updatedAt ? {} : { jobs: { ...state.jobs, [job.id]: job } }
    })
  },

  async respond(requestId, decision) {
    await api().permissions.respond(requestId, decision)
  },

  apply(event) {
    switch (event.type) {
      case 'job': {
        const before = get().jobs[event.job.id]
        set((state) => ({ jobs: { ...state.jobs, [event.job.id]: event.job } }))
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
          const fileKeys = get()
            .tabs.filter((tab) => tab.kind === 'file' && sameScope(tab.scope, scope))
            .map(tabKey)
          if (get().workSelection[event.job.id]?.pane === 'files') fileKeys.push(workKey(event.job.id))
          for (const fileKey of fileKeys) {
            const open = get().openFiles[fileKey]
            if (open?.status === 'text' && open.text === open.saved) void get().reloadFile(fileKey)
          }
        }
        return
      }
      case 'job-removed':
        set((state) => {
          const scope: CompareScope = { kind: 'job', id: event.jobId }
          const scopeKey = compareKey(scope)
          const { [event.jobId]: _job, ...jobs } = state.jobs
          const { [event.jobId]: _transcript, ...transcripts } = state.transcripts
          const { [scopeKey]: _changes, ...changes } = state.changes
          const { [event.jobId]: _activity, ...activities } = state.activities
          const { [event.jobId]: _suggestion, ...suggestions } = state.suggestions
          const { [scopeKey]: _files, ...files } = state.files
          const closed = closeTabs(state.tabs, state.activeTab, (tab) => sameScope(tabScope(tab), scope))
          const openKeys = new Set(closed.tabs.map(tabKey))
          const kept = ([key]: [string, unknown]) => keyKept(closed.tabs, openKeys, key)
          const openFiles = Object.fromEntries(Object.entries(state.openFiles).filter(kept))
          const compares = Object.fromEntries(Object.entries(state.compares).filter(kept))
          const activeJobId = state.activeJobId === event.jobId ? null : state.activeJobId
          return { jobs, transcripts, changes, activities, suggestions, files, openFiles, compares, tabs: closed.tabs, activeTab: closed.active, activeJobId }
        })
        return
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
        // A workspace just reached: learn its Claude login (for cost display) unless it's known or on its way.
        const auth = get().auths[hostId]?.status
        if (connection === 'connected' && before !== 'connected' && auth !== 'ok' && auth !== 'checking') {
          void get().checkHostAuth(hostId)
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
        if (event.status.state !== 'connected') set({ jiraCards: { status: 'idle' } })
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
    set({ jira: await api().jira.disconnect(), jiraCards: { status: 'idle' } })
  },

  async loadJiraCards(refresh) {
    if (get().jiraBusy) return
    // Old cards stay on screen during a refresh.
    set((state) => ({ jiraBusy: true, jiraCards: state.jiraCards.status === 'ready' ? state.jiraCards : { status: 'loading' } }))
    try {
      set({ jiraCards: { status: 'ready', cards: await api().jira.cards(refresh) }, cardErrors: {} })
    } catch (error) {
      set({ jiraCards: { status: 'error', message: error instanceof Error ? error.message : String(error) } })
    } finally {
      set({ jiraBusy: false })
    }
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
    if (get().standupJobId || get().standupStarting) return
    const saved = savedStandup()
    const job = saved && saved.date === localDay() ? get().jobs[saved.jobId] : undefined
    // A run cut off by a restart, stopped or failed is written again.
    if (!job || job.lastOutcome === 'stopped' || job.lastOutcome === 'failed') {
      return get().writeStandup()
    }
    set({ standupJobId: job.id, standupPost: saved?.posted ? { status: 'posted', link: saved.posted } : null })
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
        jobs: { ...state.jobs, [job.id]: job },
        tabs: closed.tabs,
        activeTab: closed.active,
        outsideSessions:
          listed?.status === 'ok'
            ? {
                ...state.outsideSessions,
                [projectId]: { ...listed, sessions: listed.sessions.filter((row) => row.sessionId !== session.sessionId) },
              }
            : state.outsideSessions,
      }
    })
    await get().openJob(job.id)
  },

  async postStandup() {
    const { standupJobId, standupDraft, standupPost } = get()
    if (!standupJobId || standupDraft === null || standupPost?.status === 'posting') return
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
        return set({ standupError: `Install the scrum plugin to write the update (/${STANDUP_SKILL}).` })
      }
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
        jobs: { ...state.jobs, [job.id]: job },
        standupJobId: job.id,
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
      const problems: string[] = []
      try {
        await get().openJob(job.id)
      } catch (error) {
        problems.push(`Started, but couldn't open the conversation: ${errorText(error)}`)
      }
      const moveProblem = await moveToInProgress(set, get, card.key, false)
      if (moveProblem) problems.push(moveProblem)
      if (problems.length) showError(problems.join('\n'))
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
      jobs: { ...state.jobs, [job.id]: job },
      tabs: closed.tabs,
      activeTab: closed.active,
      newJobProjectId: null,
      ...remembered({ ...state, draftTouched: false }, job),
    }
  })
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

type Setter = (update: (state: LoomState) => Partial<LoomState>) => void

/** Takes new project lists, closing tabs and the side bar view of projects that are gone or hidden. */
function putProjectLists(set: Setter, lists: ProjectLists): void {
  set((state) => {
    const kept = new Set([...lists.projects, ...lists.general].map((project) => project.id))
    const dirty = (key: string) => isDirty(state.compares[key]) || isOpenFileDirty(state.openFiles[key])
    const closed = closeTabs(state.tabs, state.activeTab, (tab) => closesWithProject(tab, kept, dirty))
    return {
      projects: lists.projects,
      roots: lists.roots,
      generalProjects: lists.general,
      activeProjectId: state.activeProjectId && kept.has(state.activeProjectId) ? state.activeProjectId : null,
      tabs: closed.tabs,
      activeTab: closed.active,
    }
  })
}

function putCompare(set: Setter, key: string, file: CompareFile): void {
  set((state) => ({ compares: { ...state.compares, [key]: file } }))
}

function putFile(set: Setter, key: string, file: OpenFile): void {
  set((state) => ({ openFiles: { ...state.openFiles, [key]: file } }))
}

function isOpenFileDirty(file: OpenFile | undefined): boolean {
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

function scopeOfTab(state: LoomState, key: string): CompareScope | null {
  const workJob = jobOfWorkKey(key)
  if (workJob) {
    const job = state.jobs[workJob]
    return job ? jobScope(job) : null
  }
  const tab = state.tabs.find((open) => tabKey(open) === key)
  return tab ? tabScope(tab) : null
}

/** Opens or focuses a tab, and points the side bar at its job or project. */
function showTab(set: Setter, get: () => LoomState, tab: EditorTab): void {
  const before = workScope(get())
  const leaving = get().activeTab
  if (leaving?.startsWith('location-picker:') && leaving !== tabKey(tab)) get().leavePicker()
  set((state) => {
    const keep = (key: string) => isDirty(state.compares[key]) || isOpenFileDirty(state.openFiles[key])
    const tabs = openTab(state.tabs, state.activeTab, tab, keep)
    // The tab a preview replaced loses its contents.
    const openKeys = new Set(tabs.map(tabKey))
    const openFiles = Object.fromEntries(Object.entries(state.openFiles).filter(([key]) => keyKept(tabs, openKeys, key)))
    const compares = Object.fromEntries(Object.entries(state.compares).filter(([key]) => keyKept(tabs, openKeys, key)))
    return { tabs, activeTab: tabKey(tab), openFiles, compares, homeOpen: false, ...contextOf(state, tab) }
  })
  loadSideBar(get, !sameScope(before, workScope(get())))
  checkHostAuthOnce(get, tabScope(tab))
  // A conversation's Model dropdown lists what its project's machine offers.
  const projectId = tab.kind === 'job' ? get().jobs[tab.jobId]?.projectId : tab.kind === 'chat' ? tab.projectId : undefined
  if (projectId) void get().loadModels(projectId)
}

/** The Coder workspace a job's or project's folder lives on; null on this computer. */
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

/** The linked folder the next general chat runs in (null: Loom's own folder). */
function generalRootOf(state: LoomState): string | null {
  return state.generalRootId === undefined ? defaultGeneralRoot(state.roots, state.hostStates) : state.generalRootId
}

/** Checks the Claude login of the workspace a scope lives on, the first time one of its jobs or projects opens. */
function checkHostAuthOnce(get: () => LoomState, scope: CompareScope | null): void {
  const hostId = scope ? scopeHostId(get(), scope) : null
  if (hostId && !get().auths[hostId]) void get().checkHostAuth(hostId)
}

/** The job or project a tab belongs to, unless the side bar already shows that folder. */
function contextOf(state: LoomState, tab: EditorTab): Partial<LoomState> {
  if (tab.kind === 'job') return { activeJobId: tab.jobId, activeProjectId: null }
  const scope = tabScope(tab)
  if (!scope || sameScope(scope, workScope(state))) return {}
  return scope.kind === 'job' ? { activeJobId: scope.id, activeProjectId: null } : { activeJobId: null, activeProjectId: scope.id }
}

/** Loads what the side bar shows for the current folder; `fresh` re-reads the change list even if it's loaded. */
/** Whether the standup is on screen: in the right panel (classic) or on Home. */
function standupShowing(state: Pick<LoomState, 'layout' | 'homeOpen' | 'rightPanelOpen'>): boolean {
  return state.layout === 'home' ? state.homeOpen : state.rightPanelOpen
}

function loadSideBar(get: () => LoomState, fresh: boolean): void {
  const state = get()
  const scope = workScope(state)
  if (!scope) return
  const key = compareKey(scope)
  // Source Control's count shows on the activity bar, so changes load whichever view is open.
  if (fresh || !state.changes[key]) void state.loadChanges(scope)
  if (state.sideBarOpen && state.sideView === 'explorer' && !state.files[key]) void state.loadFiles(scope)
}

async function readCompare(set: Setter, key: string, scope: CompareScope, change: ChangeRef, version: number) {
  try {
    const sides = await api().compare.read(scope, change.path, change.oldPath)
    putCompare(set, key, toCompareFile(change, sides, version))
  } catch (error) {
    putCompare(set, key, { ...change, status: 'error', message: messageOf(error) })
  }
}

function fromDisk(path: string, content: FileContent, version: number): OpenFile {
  if (content.kind === 'text') {
    return { path, status: 'text', text: content.text, saved: content.text, mtimeMs: content.mtimeMs, version, conflict: false }
  }
  return content.kind === 'binary' ? { path, status: 'binary' } : { path, status: 'too-large', size: content.size }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The day's standup job, saved so a restart shows its post instead of running the skill again. */
function savedStandup(): SavedStandup | null {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(STANDUP_KEY) ?? 'null') as unknown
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
  globalThis.localStorage?.setItem(STANDUP_KEY, JSON.stringify(entry))
}

/** After a post request: the reply's Slack link, else the skill's answer saying why it didn't post. */
async function loadPostResult(set: Setter, jobId: string): Promise<void> {
  try {
    const reply = lastReply(await api().jobs.transcript(jobId)) ?? ''
    const link = postedLink(reply)
    if (!link) return set(() => ({ standupPost: { status: 'not-posted', message: notPostedReason(reply) } }))
    set(() => ({ standupPost: { status: 'posted', link } }))
    const saved = savedStandup()
    if (saved?.jobId === jobId) saveStandup({ ...saved, posted: link })
  } catch (error) {
    set(() => ({ standupPost: { status: 'not-posted', message: errorText(error) } }))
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
    if (draft !== null) set(() => ({ standupDraft: draft }))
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
  const bySeq = new Map<number, TranscriptEntry>()
  for (const entry of [...a, ...b]) bySeq.set(entry.seq, entry)
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq)
}

/** Clears a job's Work pane file, asking first when it has unsaved edits; false when you keep them. */
function dropWorkFile(set: Setter, get: () => LoomState, jobId: string): boolean {
  const key = workKey(jobId)
  const unsaved = isDirty(get().compares[key]) || isOpenFileDirty(get().openFiles[key])
  if (unsaved && !window.confirm('This file has unsaved changes. Open another one and lose them?')) return false
  set((state) => ({ compares: withoutKey(state.compares, key), openFiles: withoutKey(state.openFiles, key) }))
  return true
}

/** Loads a job's conversation once; an empty list marks it loading, so live events start collecting now. */
async function loadTranscript(set: Setter, get: () => LoomState, jobId: string): Promise<void> {
  if (get().transcripts[jobId]) return
  set((state) => ({ transcripts: { ...state.transcripts, [jobId]: [] } }))
  const entries = await api().jobs.transcript(jobId)
  set((state) => {
    const live = state.transcripts[jobId] ?? []
    return { transcripts: { ...state.transcripts, [jobId]: mergeEntries(entries, live) } }
  })
}

/** Projects whose jobs show: your repos and general chats' folders. */
export function visibleIds(state: Pick<LoomState, 'projects' | 'generalProjects'>): Set<string> {
  return new Set([...state.projects, ...state.generalProjects].map((project) => project.id))
}

function readWatched(): string[] {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(WATCH_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/**
 * Moves a card a job was just started for to In progress. Returns what went wrong, also shown on the card unless
 * `show` is false (the caller shows it with its own problems).
 */
async function moveToInProgress(set: Setter, get: () => LoomState, key: string, show = true): Promise<string | null> {
  try {
    await api().jira.moveToInProgress(key)
    // Shown in its new list now; a refresh already running would otherwise skip ours.
    set((state) => ({ jiraCards: movedToInProgress(state.jiraCards, key) }))
    await get().loadJiraCards(true)
    return null
  } catch (error) {
    const problem = `Started, but couldn't move it to In Progress: ${errorText(error)}`
    if (show) set((state) => ({ cardErrors: { ...state.cardErrors, [key]: problem } }))
    return problem
  }
}
