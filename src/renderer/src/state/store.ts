import { create } from 'zustand'
import type {
  ApprovalMode,
  AuthState,
  FileChange,
  GitHubPullRequests,
  Job,
  JobActivity,
  JiraCard,
  JiraStatus,
  LoomEvent,
  PermissionDecision,
  PermissionRequest,
  Project,
  RepoInfo,
  SkillInfo,
  TranscriptEntry,
} from '@shared/models'

type AuthView = AuthState | { status: 'checking' }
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

type SkillsView = { status: 'loading' } | { status: 'ready'; skills: SkillInfo[] } | { status: 'error'; message: string }

interface LoomState {
  auth: AuthView
  authBypassed: boolean
  projects: Project[]
  jobs: Record<string, Job>
  transcripts: Record<string, TranscriptEntry[]>
  streaming: Record<string, string>
  /** What each running job is doing now; absent between turns. */
  activities: Record<string, JobActivity>
  permissions: Record<string, PermissionRequest>
  skills: Record<string, SkillsView>
  repos: Record<string, RepoView>
  changes: Record<string, ChangesView>
  openJobIds: string[]
  activeJobId: string | null
  newJobProjectId: string | null
  newJobDraft: JobDraft | null
  jira: JiraStatus | null
  jiraCards: JiraCardsView
  jiraBusy: boolean
  /** Null until loaded. */
  approvalMode: ApprovalMode | null
  /** Null until the first load finishes. */
  pullRequests: GitHubPullRequests | null
  pullRequestsBusy: boolean

  init(): Promise<void>
  checkAuth(): Promise<void>
  bypassAuth(): void
  setApprovalMode(mode: ApprovalMode): Promise<void>
  addProject(): Promise<void>
  removeProject(projectId: string): Promise<void>
  loadSkills(projectId: string): Promise<void>
  loadRepo(projectId: string): Promise<void>
  loadChanges(jobId: string): Promise<void>
  openFolder(jobId: string): Promise<void>
  openJob(jobId: string): Promise<void>
  closeTab(jobId: string): void
  showNewJob(projectId: string | null, draft?: JobDraft): void
  createJob(input: Parameters<typeof window.loom.jobs.create>[0]): Promise<void>
  send(jobId: string, text: string): Promise<void>
  stop(jobId: string): Promise<void>
  removeJob(jobId: string): Promise<void>
  respond(requestId: string, decision: PermissionDecision): Promise<void>
  apply(event: LoomEvent): void
  connectJira(): Promise<void>
  cancelJira(): Promise<void>
  selectJiraSite(siteId: string): Promise<void>
  disconnectJira(): Promise<void>
  loadJiraCards(refresh: boolean): Promise<void>
  loadPullRequests(): Promise<void>
  startFromCard(card: JiraCard): void
}

const api = () => window.loom

/** Dollar figures are hidden on a Claude subscription, where they are API-price estimates, not charges. */
export const useCostVisible = () => useLoom((s) => !(s.auth.status === 'ok' && s.auth.subscription))

export const useLoom = create<LoomState>()((set, get) => ({
  auth: { status: 'checking' },
  authBypassed: false,
  projects: [],
  jobs: {},
  transcripts: {},
  streaming: {},
  activities: {},
  permissions: {},
  skills: {},
  repos: {},
  changes: {},
  openJobIds: [],
  activeJobId: null,
  newJobProjectId: null,
  newJobDraft: null,
  jira: null,
  jiraCards: { status: 'idle' },
  jiraBusy: false,
  approvalMode: null,
  pullRequests: null,
  pullRequestsBusy: false,

  async init() {
    api().onEvent((event) => get().apply(event))
    const [projects, jobs, pending, approvalMode] = await Promise.all([
      api().projects.list(),
      api().jobs.list(),
      api().permissions.pending(),
      api().settings.approvalMode(),
    ])
    set({
      approvalMode,
      projects,
      jobs: Object.fromEntries(jobs.map((job) => [job.id, job])),
      permissions: Object.fromEntries(pending.map((request) => [request.id, request])),
    })
    void get().loadPullRequests()
    void api()
      .jira.status()
      .then((jira) => {
        set({ jira })
        if (jira.state === 'connected') void get().loadJiraCards(false)
      })
    await get().checkAuth()
  },

  async checkAuth() {
    set({ auth: { status: 'checking' } })
    set({ auth: await api().auth.check() })
  },

  bypassAuth() {
    set({ authBypassed: true })
  },

  async setApprovalMode(mode) {
    const previous = get().approvalMode
    set({ approvalMode: mode })
    try {
      await api().settings.setApprovalMode(mode)
    } catch (error) {
      set({ approvalMode: previous })
      throw error
    }
  },

  async addProject() {
    const project = await api().projects.add()
    if (!project) return
    set((state) => ({
      projects: state.projects.some((p) => p.id === project.id)
        ? state.projects
        : [...state.projects, project].sort((a, b) => a.name.localeCompare(b.name)),
    }))
  },

  async removeProject(projectId) {
    await api().projects.remove(projectId)
    set((state) => ({ projects: state.projects.filter((p) => p.id !== projectId) }))
  },

  async loadRepo(projectId) {
    if (get().repos[projectId]) return
    set((state) => ({ repos: { ...state.repos, [projectId]: { status: 'loading' } } }))
    // A folder git can't read is treated like one without git: no worktree option.
    const repo = await api()
      .projects.repo(projectId)
      .catch(() => null)
    set((state) => ({ repos: { ...state.repos, [projectId]: { status: 'ready', repo } } }))
  },

  async loadChanges(jobId) {
    const current = get().changes[jobId]
    if (current?.status === 'loading') return
    // Keep showing the last list while it refreshes.
    const files = current?.status === 'ready' ? current.files : undefined
    set((state) => ({ changes: { ...state.changes, [jobId]: { status: 'loading', files } } }))
    try {
      const fresh = await api().jobs.changes(jobId)
      set((state) => ({ changes: { ...state.changes, [jobId]: { status: 'ready', files: fresh } } }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set((state) => ({ changes: { ...state.changes, [jobId]: { status: 'error', message } } }))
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

  async openJob(jobId) {
    const alreadyLoaded = Boolean(get().transcripts[jobId])
    set((state) => ({
      activeJobId: jobId,
      newJobProjectId: null,
      openJobIds: state.openJobIds.includes(jobId) ? state.openJobIds : [...state.openJobIds, jobId],
      // An empty list marks the job as loading, so live events start collecting now.
      transcripts: alreadyLoaded ? state.transcripts : { ...state.transcripts, [jobId]: [] },
    }))
    if (alreadyLoaded) return
    const entries = await api().jobs.transcript(jobId)
    set((state) => {
      const live = state.transcripts[jobId] ?? []
      return { transcripts: { ...state.transcripts, [jobId]: mergeEntries(entries, live) } }
    })
  },

  closeTab(jobId) {
    set((state) => {
      const openJobIds = state.openJobIds.filter((id) => id !== jobId)
      const activeJobId = state.activeJobId === jobId ? (openJobIds.at(-1) ?? null) : state.activeJobId
      return { openJobIds, activeJobId }
    })
  },

  showNewJob(projectId, draft) {
    const newJobProjectId = projectId ?? get().projects[0]?.id ?? null
    set({ newJobProjectId, newJobDraft: draft ?? null, activeJobId: null })
    if (newJobProjectId) void get().loadRepo(newJobProjectId)
  },

  async createJob(input) {
    const job = await api().jobs.create(input)
    set((state) => ({ jobs: { ...state.jobs, [job.id]: job } }))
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

  async respond(requestId, decision) {
    await api().permissions.respond(requestId, decision)
  },

  apply(event) {
    switch (event.type) {
      case 'job': {
        const before = get().jobs[event.job.id]
        set((state) => ({ jobs: { ...state.jobs, [event.job.id]: event.job } }))
        if (before && turnEnded(before.status, event.job.status) && get().changes[event.job.id]) {
          void get().loadChanges(event.job.id)
        }
        return
      }
      case 'job-removed':
        set((state) => {
          const { [event.jobId]: _job, ...jobs } = state.jobs
          const { [event.jobId]: _transcript, ...transcripts } = state.transcripts
          const { [event.jobId]: _changes, ...changes } = state.changes
          const { [event.jobId]: _activity, ...activities } = state.activities
          const openJobIds = state.openJobIds.filter((id) => id !== event.jobId)
          const activeJobId = state.activeJobId === event.jobId ? (openJobIds.at(-1) ?? null) : state.activeJobId
          return { jobs, transcripts, changes, activities, openJobIds, activeJobId }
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
      set({ jiraCards: { status: 'ready', cards: await api().jira.cards(refresh) } })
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
}))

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
