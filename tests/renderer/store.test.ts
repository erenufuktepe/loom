import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatChoices, ExternalSession, Host, JiraCard, Job, NewJobInput, Project, TranscriptEntry } from '@shared/models'
import type { LoomApi } from '../../src/shared/ipc'
import { rememberedProject, useLoom } from '../../src/renderer/src/state/store'

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const job = (id: string, choices: Partial<Job> = {}): Job => ({
  id,
  projectId: 'p',
  title: id,
  titleSource: 'auto',
  kind: 'chat',
  skill: null,
  jiraKey: null,
  worktree: null,
  sessionId: null,
  status: 'idle',
  costUsd: 0,
  turnStartedAt: null,
  lastOutcome: null,
  unread: false,
  model: null,
  effort: null,
  mode: 'auto',
  createdAt: 1,
  updatedAt: 1,
  ...choices,
})

const DEFAULTS: ChatChoices = { model: null, effort: null, mode: 'auto' }

describe('store chat choices', () => {
  let replies: { patch: Partial<ChatChoices>; reply: ReturnType<typeof deferred<Job>> }[]

  beforeEach(() => {
    replies = []
    const setChoices = (_jobId: string, patch: Partial<ChatChoices>) => {
      const reply = deferred<Job>()
      replies.push({ patch, reply })
      return reply.promise
    }
    ;(globalThis as { window?: unknown }).window = { loom: { jobs: { setChoices } } as unknown as LoomApi }
    useLoom.setState({
      jobs: { a: job('a'), b: job('b') },
      pendingChoices: {},
      chatChoices: DEFAULTS,
      draftChoices: DEFAULTS,
      draftTouched: false,
      projects: [],
    })
  })

  it("keeps a newer pick when an older change's slower reply lands last", async () => {
    const model = useLoom.getState().setJobChoices('a', { model: 'opus' })
    const mode = useLoom.getState().setJobChoices('a', { mode: 'plan' })
    // Main stored the model, then the mode; the model reply was read before the mode changed.
    replies[1]!.reply.resolve(job('a', { model: 'opus', mode: 'plan' }))
    await mode
    replies[0]!.reply.resolve(job('a', { model: 'opus', mode: 'auto' }))
    await model
    expect(useLoom.getState().jobs.a).toMatchObject({ model: 'opus', mode: 'plan' })
  })

  it('lets an untouched draft follow the last choices, but keeps one the user changed', async () => {
    const first = useLoom.getState().setJobChoices('a', { mode: 'acceptEdits' })
    replies[0]!.reply.resolve(job('a', { mode: 'acceptEdits' }))
    await first
    expect(useLoom.getState().draftChoices.mode).toBe('acceptEdits')

    useLoom.getState().setDraftChoices({ mode: 'default' })
    const second = useLoom.getState().setJobChoices('b', { mode: 'plan' })
    replies[1]!.reply.resolve(job('b', { mode: 'plan' }))
    await second
    expect(useLoom.getState().chatChoices.mode).toBe('plan')
    expect(useLoom.getState().draftChoices.mode).toBe('default')

    // A new form starts from the last choices again.
    useLoom.getState().showNewJob(null)
    expect(useLoom.getState().draftChoices.mode).toBe('plan')
    const third = useLoom.getState().setJobChoices('a', { mode: 'auto' })
    replies[2]!.reply.resolve(job('a', { mode: 'auto' }))
    await third
    expect(useLoom.getState().draftChoices.mode).toBe('auto')
  })
})

describe('store job rename', () => {
  let renames: [string, string][]

  beforeEach(() => {
    renames = []
    const rename = (jobId: string, title: string) => {
      renames.push([jobId, title])
      return Promise.resolve(job(jobId, { title, titleSource: 'user' }))
    }
    ;(globalThis as { window?: unknown }).window = { loom: { jobs: { rename } } as unknown as LoomApi }
    useLoom.setState({ jobs: { a: job('a', { title: 'Fix the login bug' }) } })
  })

  it('sends the trimmed title and keeps the renamed job', async () => {
    await useLoom.getState().renameJob('a', '  Login redirect fix ')
    expect(renames).toEqual([['a', 'Login redirect fix']])
    expect(useLoom.getState().jobs.a).toMatchObject({ title: 'Login redirect fix', titleSource: 'user' })
  })

  it('sends nothing for an empty or unchanged title', async () => {
    await useLoom.getState().renameJob('a', '   ')
    await useLoom.getState().renameJob('a', ' Fix the login bug ')
    expect(renames).toEqual([])
    expect(useLoom.getState().jobs.a?.title).toBe('Fix the login bug')
  })
})

const card = (key: string, suggestedProjectId: string | null): JiraCard => ({
  key,
  projectKey: key.split('-')[0]!,
  summary: 'Fix login',
  status: 'To Do',
  stage: 'todo',
  type: null,
  priority: null,
  updated: null,
  url: `https://acme.atlassian.net/browse/${key}`,
  suggestedProjectId,
})

const project = (id: string) => ({ id }) as Project

describe('rememberedProject', () => {
  it("is the card's remembered project when Loom still has it, else none", () => {
    expect(rememberedProject(card('APP-1', 'p1'), [project('p0'), project('p1')])).toBe('p1')
    expect(rememberedProject(card('APP-1', 'gone'), [project('p1')])).toBeNull()
    expect(rememberedProject(card('APP-1', null), [project('p1')])).toBeNull()
  })
})

describe('store start working', () => {
  let creates: NewJobInput[]
  let moves: string[]
  let createReply: () => Promise<Job>
  let moveReply: () => Promise<void>
  let transcriptReply: () => Promise<never[]>

  beforeEach(() => {
    creates = []
    moves = []
    createReply = () => Promise.resolve(job('new'))
    moveReply = () => Promise.resolve()
    transcriptReply = () => Promise.resolve([])
    const loom = {
      projects: { repo: () => Promise.resolve(null) },
      jobs: {
        create: (input: NewJobInput) => {
          creates.push(input)
          return createReply()
        },
        transcript: () => transcriptReply(),
      },
      jira: {
        moveToInProgress: (key: string) => {
          moves.push(key)
          return moveReply()
        },
        cards: () => Promise.resolve([card('APP-1', 'p1')]),
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      jobs: {},
      tabs: [],
      activeTab: null,
      projects: [project('p1')],
      draftChoices: { model: 'opus', effort: 'high', mode: 'plan' },
      draftTouched: false,
      cardErrors: {},
      startingCards: {},
      jiraBusy: false,
      transcripts: {},
      newJobDraft: null,
    })
  })

  it('creates the job on its own branch with the draft choices, then moves the card', async () => {
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    expect(creates).toEqual([
      expect.objectContaining({
        projectId: 'p1',
        kind: 'chat',
        title: 'APP-1 Fix login',
        jiraKey: 'APP-1',
        branch: 'app-1-fix-login',
        model: 'opus',
        effort: 'high',
        mode: 'plan',
      }),
    ])
    expect(creates[0]!.prompt).toContain('Work on Jira card APP-1')
    expect(moves).toEqual(['APP-1'])
    expect(useLoom.getState().cardErrors).toEqual({})
  })

  it('starts one job when clicked twice quickly', async () => {
    const first = useLoom.getState().startWorking(card('APP-1', 'p1'))
    const second = useLoom.getState().startWorking(card('APP-1', 'p1'))
    await Promise.all([first, second])
    expect(creates).toHaveLength(1)
    expect(moves).toHaveLength(1)
  })

  it('opens the pre-filled form when no project is remembered for the card', async () => {
    await useLoom.getState().startWorking(card('APP-1', null))
    expect(creates).toEqual([])
    expect(moves).toEqual([])
    expect(useLoom.getState().newJobDraft).toMatchObject({ jiraKey: 'APP-1' })
  })

  it('leaves the card alone and shows the error when the job fails', async () => {
    createReply = () => Promise.reject(new Error('Branch is checked out elsewhere'))
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    expect(moves).toEqual([])
    expect(useLoom.getState().cardErrors).toEqual({ 'APP-1': 'Branch is checked out elsewhere' })
    expect(useLoom.getState().startingCards).toEqual({})
  })

  it('keeps the job and says so when the move fails', async () => {
    moveReply = () => Promise.reject(new Error('no step'))
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    expect(creates).toHaveLength(1)
    expect(useLoom.getState().jobs.new).toBeDefined()
    expect(useLoom.getState().cardErrors).toEqual({
      'APP-1': "Started, but couldn't move it to In Progress: no step",
    })
  })

  it('clears the card error when it is started again', async () => {
    useLoom.setState({ cardErrors: { 'APP-1': 'old' } })
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    expect(useLoom.getState().cardErrors).toEqual({})
  })

  it('shows the card under In Progress right after the move, even when a refresh is already running', async () => {
    useLoom.setState({ jiraBusy: true, jiraCards: { status: 'ready', cards: [card('APP-1', 'p1'), card('APP-2', 'p1')] } })
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    const view = useLoom.getState().jiraCards
    expect(view.status === 'ready' && view.cards.map((c) => [c.key, c.stage])).toEqual([
      ['APP-1', 'in-progress'],
      ['APP-2', 'todo'],
    ])
  })

  it('still moves the card when the job was created but its conversation failed to open', async () => {
    transcriptReply = () => Promise.reject(new Error('transcript unreadable'))
    await useLoom.getState().startWorking(card('APP-1', 'p1'))
    expect(moves).toEqual(['APP-1'])
    expect(useLoom.getState().jobs.new).toBeDefined()
    expect(useLoom.getState().cardErrors).toEqual({})
    expect(useLoom.getState().transcripts.new).toEqual([
      { seq: -1, item: { kind: 'error', message: expect.stringContaining('transcript unreadable') } },
    ])
  })
  it('moves a To do card when its job is started from the form', async () => {
    const input = { projectId: 'p1', kind: 'chat' as const, prompt: 'Go', jiraKey: 'APP-1' }
    await useLoom.getState().createJob(input, true)
    await vi.waitFor(() => expect(moves).toEqual(['APP-1']))
    expect(useLoom.getState().jobs.new).toBeDefined()
  })

  it('leaves the card alone unless asked, and shows a failed move on it', async () => {
    const input = { projectId: 'p1', kind: 'chat' as const, prompt: 'Go', jiraKey: 'APP-1' }
    await useLoom.getState().createJob(input)
    expect(moves).toEqual([])
    moveReply = () => Promise.reject(new Error('no step'))
    await useLoom.getState().createJob(input, true)
    await vi.waitFor(() =>
      expect(useLoom.getState().cardErrors).toEqual({ 'APP-1': "Started, but couldn't move it to In Progress: no step" }),
    )
  })
})


describe('store outside sessions', () => {
  const row: ExternalSession = { sessionId: 's1', title: 'Login tests', firstPrompt: 'Fix it', branch: null, lastActiveAt: 1 }
  let listReply: Promise<ExternalSession[]>
  let imports: [string, ExternalSession][]

  beforeEach(() => {
    listReply = Promise.resolve([row])
    imports = []
    const loom = {
      sessions: {
        list: () => listReply,
        import: (projectId: string, session: ExternalSession) => {
          imports.push([projectId, session])
          return Promise.resolve(job('imported', { projectId, sessionId: session.sessionId, title: 'Login tests' }))
        },
      },
      jobs: { transcript: () => Promise.resolve([]) },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      outsideSessions: {},
      jobs: {},
      tabs: [{ kind: 'chat', projectId: 'p1' }],
      activeTab: 'chat:p1',
      transcripts: {},
    })
  })

  it("loads a repo's outside sessions", async () => {
    const loading = useLoom.getState().loadOutsideSessions('p1')
    expect(useLoom.getState().outsideSessions.p1).toEqual({ status: 'loading' })
    await loading
    expect(useLoom.getState().outsideSessions.p1).toEqual({ status: 'ok', sessions: [row] })
  })

  it('says why the list could not load', async () => {
    listReply = Promise.reject(new Error('workspace is stopped'))
    await useLoom.getState().loadOutsideSessions('p1')
    expect(useLoom.getState().outsideSessions.p1).toEqual({ status: 'error', message: 'workspace is stopped' })
  })

  it('brings one in and shows it in place of the empty chat, off the list', async () => {
    await useLoom.getState().loadOutsideSessions('p1')
    await useLoom.getState().importSession('p1', row)
    expect(imports).toEqual([['p1', row]])
    const state = useLoom.getState()
    expect(state.jobs.imported).toMatchObject({ sessionId: 's1' })
    expect(state.tabs).toEqual([{ kind: 'job', jobId: 'imported' }])
    expect(state.outsideSessions.p1).toEqual({ status: 'ok', sessions: [] })
  })
})

describe('store standup', () => {
  let creates: NewJobInput[]
  let skills: { name: string }[]
  let transcript: TranscriptEntry[]
  let transcriptCalls: number
  let saved: Map<string, string>
  let sent: [string, string][]

  beforeEach(() => {
    creates = []
    skills = [{ name: 'scrum:daily' }]
    transcript = []
    transcriptCalls = 0
    saved = new Map()
    sent = []
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    }
    const loom = {
      skills: { list: () => Promise.resolve(skills) },
      standup: { project: () => Promise.resolve('standup-project') },
      jobs: {
        create: (input: NewJobInput) => {
          creates.push(input)
          return Promise.resolve(job(`standup-${creates.length}`, { projectId: input.projectId, status: 'running' }))
        },
        transcript: () => {
          transcriptCalls++
          return Promise.resolve(transcript)
        },
        send: (jobId: string, text: string) => {
          sent.push([jobId, text])
          return Promise.resolve()
        },
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      standupError: null,
      standupStarting: false,
      standupJobId: null,
      standupDraft: null,
      standupPost: null,
      activeJobId: null,
      jobs: {},
      tabs: [],
      activeTab: null,
      transcripts: {},
      draftChoices: { model: 'opus', effort: 'high', mode: 'auto' },
    })
  })

  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  const today = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  }

  it("starts /scrum:daily in draft mode in Loom's hidden standup project, in the background", async () => {
    await useLoom.getState().writeStandup()
    expect(creates).toEqual([
      {
        projectId: 'standup-project',
        kind: 'skill',
        skill: 'scrum:daily',
        prompt: 'draft',
        title: 'Standup',
        model: null,
        effort: null,
        mode: 'auto',
      },
    ])
    expect(useLoom.getState().standupJobId).toBe('standup-1')
    expect(useLoom.getState().activeJobId).toBeNull()
    expect(useLoom.getState().tabs).toEqual([])
    expect(JSON.parse(saved.get('loom.standup')!)).toEqual({ date: today(), jobId: 'standup-1' })
  })

  it('writes the standup once a day when the panel shows', async () => {
    await useLoom.getState().ensureStandup()
    await useLoom.getState().ensureStandup()
    expect(creates).toHaveLength(1)
  })

  it("shows today's standup again after a restart without running it again", async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'old' }))
    transcript = [{ seq: 1, item: { kind: 'assistant', text: '```\n*Today*\n• Meetings\n```' } }]
    useLoom.setState({ jobs: { old: job('old', { status: 'idle', lastOutcome: 'done' }) } })
    await useLoom.getState().ensureStandup()
    expect(creates).toEqual([])
    expect(useLoom.getState().standupJobId).toBe('old')
    expect(useLoom.getState().standupDraft).toBe('*Today*\n• Meetings')
  })

  it('runs again when the saved standup is from another day or gone', async () => {
    saved.set('loom.standup', JSON.stringify({ date: '2020-01-01', jobId: 'old' }))
    useLoom.setState({ jobs: { old: job('old', { status: 'idle' }) } })
    await useLoom.getState().ensureStandup()
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'deleted' }))
    useLoom.setState({ standupJobId: null })
    await useLoom.getState().ensureStandup()
    expect(creates).toHaveLength(2)
  })

  it("runs again when today's saved standup was stopped or failed", async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'cut' }))
    useLoom.setState({ jobs: { cut: job('cut', { status: 'idle', lastOutcome: 'stopped' }) } })
    await useLoom.getState().ensureStandup()
    expect(creates).toHaveLength(1)
  })

  it('asks before tools instead of planning when the last mode was plan', async () => {
    useLoom.setState({ draftChoices: { model: null, effort: null, mode: 'plan' } })
    await useLoom.getState().writeStandup()
    expect(creates[0]!.mode).toBe('default')
  })

  it('notes, without an error, that the scrum plugin is missing', async () => {
    skills = [{ name: 'jira:status' }]
    await useLoom.getState().writeStandup()
    expect(creates).toEqual([])
    expect(useLoom.getState()).toMatchObject({ standupMissing: true, standupError: null })
  })

  it("shows the draft from the job's last reply when its turn ends", async () => {
    transcript = [{ seq: 1, item: { kind: 'assistant', text: '```\n*Today*\n• Meetings\n```' } }]
    useLoom.setState({ standupJobId: 'standup', standupDraft: 'old', jobs: { standup: job('standup', { status: 'running' }) } })
    useLoom.getState().apply({ type: 'job', job: job('standup', { status: 'idle' }) })
    await vi.waitFor(() => expect(useLoom.getState().standupDraft).toBe('*Today*\n• Meetings'))
  })

  it('asks the standup job to post the draft in the thread', async () => {
    useLoom.setState({ standupJobId: 'standup', standupDraft: '*Today*', jobs: { standup: job('standup', { status: 'idle' }) } })
    await useLoom.getState().postStandup()
    expect(sent).toHaveLength(1)
    expect(sent[0]![0]).toBe('standup')
    expect(sent[0]![1]).toMatch(/today's message from the configured standup bot/)
    expect(sent[0]![1]).toMatch(/more than one, or I already replied in that thread today, do not post/)
    expect(useLoom.getState().standupPost).toEqual({ status: 'posting' })
  })

  it("shows the reply's link once posted, keeps the draft, and remembers it for the day", async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'standup' }))
    transcript = [
      { seq: 1, item: { kind: 'assistant', text: '```\n*Today*\n```' } },
      { seq: 2, item: { kind: 'assistant', text: 'Posted: https://team.slack.com/archives/C1/p2' } },
    ]
    useLoom.setState({
      standupJobId: 'standup',
      standupDraft: '*Today*',
      standupPost: { status: 'posting' },
      jobs: { standup: job('standup', { status: 'running' }) },
    })
    useLoom.getState().apply({ type: 'job', job: job('standup', { status: 'idle' }) })
    await vi.waitFor(() =>
      expect(useLoom.getState().standupPost).toEqual({ status: 'posted', link: 'https://team.slack.com/archives/C1/p2' }),
    )
    expect(useLoom.getState().standupDraft).toBe('*Today*')
    expect(JSON.parse(saved.get('loom.standup')!).posted).toBe('https://team.slack.com/archives/C1/p2')
  })

  it("says why when the skill didn't post", async () => {
    transcript = [{ seq: 1, item: { kind: 'assistant', text: "The bot hasn't posted today's thread yet." } }]
    useLoom.setState({ standupJobId: 'standup', standupPost: { status: 'posting' }, jobs: { standup: job('standup', { status: 'running' }) } })
    useLoom.getState().apply({ type: 'job', job: job('standup', { status: 'idle' }) })
    await vi.waitFor(() =>
      expect(useLoom.getState().standupPost).toEqual({ status: 'not-posted', message: "The bot hasn't posted today's thread yet." }),
    )
  })

  it("shows today's post as posted after a restart", async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'old', posted: 'https://team.slack.com/archives/C1/p2' }))
    useLoom.setState({ jobs: { old: job('old', { status: 'idle', lastOutcome: 'done' }) } })
    await useLoom.getState().ensureStandup()
    expect(useLoom.getState().standupPost).toEqual({ status: 'posted', link: 'https://team.slack.com/archives/C1/p2' })
  })

  it("keeps today's post when the standup is written again, so it can't be posted twice", async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'old', posted: 'https://team.slack.com/archives/C1/p2' }))
    useLoom.setState({ standupPost: { status: 'posted', link: 'https://team.slack.com/archives/C1/p2' } })
    await useLoom.getState().writeStandup()
    expect(useLoom.getState().standupPost).toEqual({ status: 'posted', link: 'https://team.slack.com/archives/C1/p2' })
    expect(JSON.parse(saved.get('loom.standup')!).posted).toBe('https://team.slack.com/archives/C1/p2')
  })

  it('refuses to post again on a day already posted', async () => {
    saved.set('loom.standup', JSON.stringify({ date: today(), jobId: 'new', posted: 'https://team.slack.com/archives/C1/p2' }))
    useLoom.setState({ standupJobId: 'new', standupDraft: '*Today*', standupPost: null, jobs: { new: job('new', { status: 'idle' }) } })
    await useLoom.getState().postStandup()
    expect(sent).toEqual([])
    expect(useLoom.getState().standupPost).toEqual({ status: 'posted', link: 'https://team.slack.com/archives/C1/p2' })
  })

  it("posts normally when yesterday's standup was posted", async () => {
    saved.set('loom.standup', JSON.stringify({ date: '2020-01-01', jobId: 'old', posted: 'x' }))
    await useLoom.getState().writeStandup()
    expect(useLoom.getState().standupPost).toBeNull()
  })

  it('ignores turn ends of other jobs', async () => {
    useLoom.setState({ standupJobId: 'standup', jobs: { other: job('other', { status: 'running' }) } })
    useLoom.getState().apply({ type: 'job', job: job('other', { status: 'idle' }) })
    await Promise.resolve()
    expect(transcriptCalls).toBe(0)
  })
})

describe('store home', () => {
  let saved: Map<string, string>

  beforeEach(() => {
    saved = new Map()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    }
    ;(globalThis as { window?: unknown }).window = { loom: {} as unknown as LoomApi, confirm: () => true }
    useLoom.setState({
      homeOpen: true,
      // A standup already chosen for today, so showing Home starts nothing.
      standupJobId: 'standup',
      tabs: [{ kind: 'new-job' }],
      activeTab: null,
      activeJobId: null,
      openFiles: {},
      compares: {},
      projects: [],
    })
  })

  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('hides Home when a tab opens and shows it again from the sidebar', () => {
    useLoom.getState().activateTab('new-job')
    expect(useLoom.getState().homeOpen).toBe(false)
    useLoom.getState().showHome()
    expect(useLoom.getState().homeOpen).toBe(true)
  })

  it('goes back to Home when the last tab closes', () => {
    useLoom.getState().activateTab('new-job')
    useLoom.getState().closeTab('new-job')
    expect(useLoom.getState()).toMatchObject({ tabs: [], activeTab: null, homeOpen: true })
  })

  it("saves the Work pane's visibility and its diff layout", () => {
    useLoom.setState({ workDiffLayout: 'inline', workPaneOpen: true })
    useLoom.getState().setWorkDiffLayout('split')
    useLoom.getState().toggleWorkPane()
    expect(useLoom.getState()).toMatchObject({ workDiffLayout: 'split', workPaneOpen: false })
    expect(saved.get('loom.workDiffLayout')).toBe('split')
    expect(saved.get('loom.workPane')).toBe('closed')
  })
})

describe('store general chat', () => {
  let creates: NewJobInput[]
  let places: (string | null)[]

  beforeEach(() => {
    creates = []
    places = []
    const loom = {
      general: {
        project: (rootId: string | null) => {
          places.push(rootId)
          return Promise.resolve('general-1')
        },
      },
      jobs: {
        create: (input: NewJobInput) => {
          creates.push(input)
          return Promise.resolve(job('g1', { projectId: 'general-1' }))
        },
        transcript: () => Promise.resolve([]),
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      jobs: {},
      tabs: [],
      activeTab: null,
      transcripts: {},
      projects: [project('p1')],
      generalProjects: [],
      roots: [
        { id: 'local', name: 'repos', path: '/work', hiddenCount: 0, hostId: null },
        { id: 'remote', name: 'src', path: '/home/me/src', hiddenCount: 0, hostId: 'h1' },
      ],
      hosts: [{ id: 'h1', kind: 'coder', address: 'alice/dev', agent: null, label: 'dev' }],
      hostStates: { h1: { hostId: 'h1', connection: 'connected', message: null } },
      chatChoices: { model: null, effort: null, mode: 'auto' },
      generalRootId: 'local',
    })
  })

  it('opens a fresh draft that picks its place for you', () => {
    useLoom.getState().newGeneralChat()
    expect(useLoom.getState()).toMatchObject({ activeTab: 'general', generalRootId: undefined })
  })

  it('starts the chat in the chosen place and swaps the draft for the job', async () => {
    useLoom.getState().newGeneralChat()
    useLoom.getState().setGeneralRoot(null)
    await useLoom.getState().startGeneralChat('Which repo owns checkout?')
    expect(places).toEqual([null])
    expect(creates).toEqual([expect.objectContaining({ projectId: 'general-1', kind: 'chat', prompt: 'Which repo owns checkout?' })])
    expect(useLoom.getState().tabs).toEqual([{ kind: 'job', jobId: 'g1' }])
  })

  it('runs on the connected workspace when you leave the place alone', async () => {
    useLoom.getState().newGeneralChat()
    await useLoom.getState().startGeneralChat('Hi')
    expect(places).toEqual(['remote'])
  })
})

describe('store board moves', () => {
  let moves: [string, string][]
  let moveReply: () => Promise<void>
  let cards: JiraCard[]
  const boardCard = (key: string, status: string, stage: JiraCard['stage']) =>
    ({ ...card(key, 'p1'), status, stage }) as JiraCard

  beforeEach(() => {
    moves = []
    moveReply = () => Promise.resolve()
    cards = [boardCard('APP-1', 'In Progress', 'in-progress')]
    const loom = {
      jira: {
        moveTo: (key: string, status: string) => {
          moves.push([key, status])
          return moveReply()
        },
        cards: () => Promise.resolve(cards),
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      jobs: {},
      jiraBusy: false,
      cardErrors: {},
      startingCards: {},
      movingCards: {},
      jiraCards: { status: 'ready', cards },
    })
  })

  const doneColumn = { name: 'Done', statuses: ['Done'], status: 'Done', stage: 'done' as const, cards: [] }

  it('moves the card to the column right away, asks Jira, then shows what Jira says', async () => {
    const moving = useLoom.getState().moveCard(cards[0]!, doneColumn)
    expect(useLoom.getState().jiraCards).toMatchObject({ cards: [{ key: 'APP-1', status: 'Done', stage: 'done' }] })
    expect(useLoom.getState().movingCards).toEqual({ 'APP-1': true })
    cards = [boardCard('APP-1', 'Done', 'done')]
    await moving
    expect(moves).toEqual([['APP-1', 'Done']])
    expect(useLoom.getState()).toMatchObject({ movingCards: {}, jiraCards: { cards: [{ status: 'Done' }] } })
  })

  it('puts the card back and says why when Jira refuses', async () => {
    moveReply = () => Promise.reject(new Error("There's no step from In Progress to Done for APP-1."))
    await useLoom.getState().moveCard(cards[0]!, doneColumn)
    expect(useLoom.getState().jiraCards).toMatchObject({ cards: [{ status: 'In Progress' }] })
    expect(useLoom.getState().cardErrors['APP-1']).toContain('no step')
  })

  it('does nothing when dropped on its own column, a merged one too', async () => {
    const statuses = ['Doing', 'In Progress']
    const own = { ...doneColumn, name: 'Doing', statuses, status: 'Doing', stage: 'in-progress' as const }
    await useLoom.getState().moveCard(cards[0]!, own)
    expect(moves).toEqual([])
  })
})

describe('store job workspace', () => {
  let compareReads: string[]
  let fileReads: string[]
  let changeLoads: number

  beforeEach(() => {
    compareReads = []
    fileReads = []
    changeLoads = 0
    const loom = {
      compare: {
        read: (_scope: unknown, path: string) => {
          compareReads.push(path)
          return Promise.resolve({ before: { kind: 'text', text: 'a' }, after: { kind: 'text', text: 'b' }, mtimeMs: 1 })
        },
      },
      files: {
        read: (_scope: unknown, path: string) => {
          fileReads.push(path)
          return Promise.resolve({ kind: 'text', text: 'hello', mtimeMs: 1 })
        },
        list: () => Promise.resolve({ files: ['a.ts'], truncated: false }),
      },
      jobs: {
        changes: () => {
          changeLoads++
          return Promise.resolve([])
        },
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi, confirm: () => true }
    const worktree = { root: '/w', path: '/w', branch: 'fix', baseRef: 'main' }
    useLoom.setState({
      jobs: { j1: job('j1', { worktree }) },
      tabs: [{ kind: 'job', jobId: 'j1' }],
      activeTab: 'job:j1',
      workSelection: {},
      compares: {},
      openFiles: {},
      changes: {},
      files: {},
    })
  })

  it('shows a changed file as a diff under the job, without opening a tab', async () => {
    await useLoom.getState().selectWorkFile('j1', 'src/a.ts', null)
    expect(compareReads).toEqual(['src/a.ts'])
    expect(useLoom.getState().compares['work:j1']).toMatchObject({ status: 'ready', path: 'src/a.ts' })
    expect(useLoom.getState().tabs).toEqual([{ kind: 'job', jobId: 'j1' }])
  })

  it('opens a file from the Files list, loading the list once', async () => {
    useLoom.getState().showWorkPane('j1', 'files')
    useLoom.getState().showWorkPane('j1', 'files')
    await Promise.resolve()
    expect(useLoom.getState().files['job:j1']).toBeDefined()
    await useLoom.getState().selectWorkFile('j1', 'a.ts', null)
    expect(fileReads).toEqual(['a.ts'])
    expect(useLoom.getState().openFiles['work:j1']).toMatchObject({ status: 'text', text: 'hello' })
  })

  it('keeps the shown file while another tab opens, and drops it with the job tab', async () => {
    await useLoom.getState().selectWorkFile('j1', 'src/a.ts', null)
    useLoom.getState().showBoard()
    expect(useLoom.getState().compares['work:j1']).toBeDefined()
    useLoom.getState().closeTab('job:j1')
    expect(useLoom.getState().compares['work:j1']).toBeUndefined()
  })

  it('reloads the shown diff when the change list is read again', async () => {
    await useLoom.getState().selectWorkFile('j1', 'src/a.ts', null)
    await useLoom.getState().loadChanges({ kind: 'job', id: 'j1' })
    await vi.waitFor(() => expect(compareReads).toEqual(['src/a.ts', 'src/a.ts']))
    expect(changeLoads).toBe(1)
  })
})

describe('store watch', () => {
  let transcriptCalls: string[]
  let saved: Map<string, string>

  beforeEach(() => {
    transcriptCalls = []
    saved = new Map()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    }
    const loom = {
      jobs: {
        transcript: (jobId: string) => {
          transcriptCalls.push(jobId)
          return Promise.resolve([])
        },
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      jobs: {
        a: job('a', { projectId: 'p1', status: 'running', updatedAt: 1 }),
        b: job('b', { projectId: 'p1', updatedAt: 2 }),
      },
      projects: [project('p1')],
      generalProjects: [],
      watched: [],
      transcripts: {},
      tabs: [],
      activeTab: null,
    })
  })

  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it("opens Watch with its own picks and loads their conversations", async () => {
    useLoom.getState().showWatch()
    await Promise.resolve()
    expect(useLoom.getState().activeTab).toBe('watch')
    expect(transcriptCalls).toEqual(['a', 'b'])
  })

  it('starts a toggle from the shown picks, saves it, and loads a newly picked job once', async () => {
    useLoom.getState().toggleWatch('a')
    expect(useLoom.getState().watched).toEqual(['b'])
    expect(saved.get('loom.watch')).toBe('["b"]')
    useLoom.getState().toggleWatch('a')
    useLoom.getState().toggleWatch('a')
    useLoom.getState().toggleWatch('a')
    await Promise.resolve()
    expect(useLoom.getState().watched).toEqual(['b', 'a'])
    expect(transcriptCalls).toEqual(['a'])
  })

  it('swaps a job into another one\'s place, and picks by itself again when asked', async () => {
    useLoom.setState({ watched: ['a'] })
    useLoom.getState().swapWatch('a', 'b')
    await Promise.resolve()
    expect(useLoom.getState().watched).toEqual(['b'])
    expect(transcriptCalls).toEqual(['b'])
    useLoom.getState().autoWatch()
    expect(useLoom.getState().watched).toEqual([])
    expect(saved.get('loom.watch')).toBe('[]')
  })

  it('loads the conversation of a job that comes into Watch by itself', async () => {
    useLoom.getState().showWatch()
    await Promise.resolve()
    useLoom.getState().apply({ type: 'job', job: job('c', { projectId: 'p1', status: 'needs-approval', updatedAt: 9 }) })
    await Promise.resolve()
    expect(transcriptCalls).toEqual(['a', 'b', 'c'])
  })
})

describe('store repos', () => {
  let reads: string[]

  beforeEach(() => {
    reads = []
    const loom = {
      projects: {
        repo: (projectId: string) => {
          reads.push(projectId)
          return Promise.resolve({ branch: 'main', changed: reads.length })
        },
      },
      kerberos: { status: () => Promise.resolve(null) },
      kube: { list: () => Promise.resolve([]) },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      projects: [
        { ...project('local'), hostId: null },
        { ...project('remote-on'), hostId: 'h1' },
        { ...project('remote-off'), hostId: 'h2' },
      ],
      hostStates: {
        h1: { hostId: 'h1', connection: 'connected', message: null },
        h2: { hostId: 'h2', connection: 'idle', message: null },
      },
      repos: {},
      tabs: [],
      activeTab: null,
    })
  })

  it('reads repos on this computer and connected workspaces, never connecting to another', async () => {
    useLoom.getState().showRepos()
    await Promise.resolve()
    expect(useLoom.getState().activeTab).toBe('repos')
    expect(reads.sort()).toEqual(['local', 'remote-on'])
  })

  it('reads a repo again only when asked to', async () => {
    await useLoom.getState().loadRepo('local')
    await useLoom.getState().loadRepo('local')
    expect(reads).toEqual(['local'])
    await useLoom.getState().loadRepo('local', true)
    expect(reads).toEqual(['local', 'local'])
    expect(useLoom.getState().repos.local).toEqual({ status: 'ready', repo: { branch: 'main', changed: 2 } })
  })
})

describe('store workspace connected', () => {
  it('reads the branches of its repos when Repos is open, and its Kerberos ticket', async () => {
    const reads: string[] = []
    const tickets: [string | null, boolean | undefined][] = []
    const loom = {
      projects: { repo: (projectId: string) => (reads.push(projectId), Promise.resolve({ branch: 'main', changed: 0 })) },
      hosts: { auth: () => Promise.resolve({ status: 'ok' }) },
      kerberos: {
        status: (hostId: string | null, readTicket?: boolean) => (
          tickets.push([hostId, readTicket]), Promise.resolve({ principal: null, hasPassword: false, renewedAt: null, ticket: null })
        ),
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      projects: [
        { ...project('on-host'), hostId: 'h1' },
        { ...project('local'), hostId: null },
      ],
      hosts: [{ id: 'h1' } as Host],
      hostStates: { h1: { hostId: 'h1', connection: 'connecting', message: null } },
      auths: { h1: { status: 'ok' } as never },
      repos: {},
      tabs: [{ kind: 'repos' }],
    })
    useLoom.getState().apply({ type: 'host', state: { hostId: 'h1', connection: 'connected', message: null } })
    await Promise.resolve()
    expect(reads).toEqual(['on-host'])
    // Once for the connect itself; Repos being open reads every machine again.
    expect(tickets).toContainEqual(['h1', true])
  })
})

describe('store kerberos', () => {
  it('reads each machine, asking for the ticket only where Loom is connected, and keeps what setup returns', async () => {
    const asked: [string | null, boolean | undefined][] = []
    const status = (principal: string | null) => ({ principal, hasPassword: !!principal, renewedAt: null, ticket: null })
    const loom = {
      projects: { repo: () => Promise.resolve(null) },
      kerberos: {
        status: (hostId: string | null, readTicket?: boolean) => (asked.push([hostId, readTicket]), Promise.resolve(status(null))),
        setup: (_hostId: string | null, principal: string) => Promise.resolve(status(principal)),
      },
      kube: { list: () => Promise.resolve([]) },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({
      projects: [],
      hosts: [{ id: 'h1' } as Host, { id: 'h2' } as Host],
      hostStates: { h1: { hostId: 'h1', connection: 'connected', message: null } },
      kerberos: {},
    })
    useLoom.getState().refreshRepos()
    await vi.waitFor(() => expect(Object.keys(useLoom.getState().kerberos).sort()).toEqual(['h1', 'h2', 'local']))
    expect(asked).toEqual([
      [null, true],
      ['h1', true],
      ['h2', false],
    ])
    await useLoom.getState().setupKerberos('h1', 'me@EXAMPLE.COM', 'secret')
    expect(useLoom.getState().kerberos.h1).toMatchObject({ principal: 'me@EXAMPLE.COM', hasPassword: true })
  })
})

describe('store kube', () => {
  it('reads every machine when Repos refreshes, and keeps what a save returns', async () => {
    const listed: (string | null)[] = []
    const folder = (path: string) => ({ path, files: [], error: null })
    const loom = {
      projects: { repo: () => Promise.resolve(null) },
      kerberos: { status: () => Promise.resolve(null) },
      kube: {
        list: (hostId: string | null) => (listed.push(hostId), Promise.resolve([folder('/k')])),
        save: () => Promise.resolve([folder('/k'), folder('/saved')]),
      },
    }
    ;(globalThis as { window?: unknown }).window = { loom: loom as unknown as LoomApi }
    useLoom.setState({ projects: [], hosts: [{ id: 'h1' } as Host], hostStates: {}, kube: {} })
    useLoom.getState().refreshRepos()
    await vi.waitFor(() => expect(Object.keys(useLoom.getState().kube).sort()).toEqual(['h1', 'local']))
    expect(listed).toEqual([null, 'h1'])
    await useLoom.getState().saveKube('h1', { folder: '/k', name: 'c', text: 'x', mode: 'new' })
    expect(useLoom.getState().kube.h1!.map((entry) => entry.path)).toEqual(['/k', '/saved'])
  })
})

describe('store repo chats', () => {
  beforeEach(() => {
    ;(globalThis as { window?: unknown }).window = { loom: { jobs: { transcript: () => Promise.resolve([]) } } as unknown as LoomApi }
    useLoom.setState({
      jobs: { old: job('old', { projectId: 'p1', updatedAt: 5 }) },
      tabs: [],
      activeTab: null,
      homeOpen: true,
      transcripts: {},
    })
  })

  it("Chat reopens the repo's latest job", () => {
    useLoom.getState().openProjectChat('p1')
    expect(useLoom.getState().tabs).toEqual([{ kind: 'job', jobId: 'old' }])
  })

  it('New chat opens an empty chat even when the repo has jobs', () => {
    useLoom.getState().newChat('p1')
    const state = useLoom.getState()
    expect(state.tabs).toEqual([{ kind: 'chat', projectId: 'p1' }])
    expect(state.activeTab).toBe('chat:p1')
    expect(state.homeOpen).toBe(false)
  })
})

describe('store notifications', () => {
  it("opens the job whose notification was clicked", () => {
    useLoom.setState({ tabs: [], activeTab: null, homeOpen: true, jobs: { j: job('j') }, transcripts: { j: [] } })
    useLoom.getState().apply({ type: 'open-job', jobId: 'j' })
    expect(useLoom.getState()).toMatchObject({ activeTab: 'job:j', homeOpen: false })
  })
})

describe('store subagents', () => {
  beforeEach(() => {
    useLoom.setState({ agents: {}, jobs: { j: job('j') } })
  })

  it("keeps each job's running subagents and drops the job's entry when none are left", () => {
    useLoom.getState().apply({ type: 'agents', jobId: 'j', running: ['t1', 't2'] })
    expect(useLoom.getState().agents).toEqual({ j: ['t1', 't2'] })
    useLoom.getState().apply({ type: 'agents', jobId: 'j', running: [] })
    expect(useLoom.getState().agents).toEqual({})
  })
})

describe('store history', () => {
  beforeEach(() => {
    useLoom.setState({ tabs: [], activeTab: null, homeOpen: true, historyFilter: { query: '', projectId: null }, historyFocus: 0 })
  })

  it('opens the Chats tab and asks it to focus its search', () => {
    useLoom.getState().showHistory()
    const state = useLoom.getState()
    expect(state.tabs).toEqual([{ kind: 'history' }])
    expect(state.activeTab).toBe('history')
    expect(state.homeOpen).toBe(false)
    expect(state.historyFocus).toBe(1)
  })

  it('narrows to a repo and clears the search when given one', () => {
    useLoom.getState().setHistoryFilter({ query: 'abc' })
    useLoom.getState().showHistory('p1')
    expect(useLoom.getState().historyFilter).toEqual({ query: '', projectId: 'p1' })
  })

  it('keeps the repo when the same one is picked again', () => {
    useLoom.getState().showHistory('p1')
    useLoom.getState().showHistory('p1')
    expect(useLoom.getState().historyFilter).toEqual({ query: '', projectId: 'p1' })
    expect(useLoom.getState().tabs).toEqual([{ kind: 'history' }])
  })

  it('keeps the filter when opened without a repo', () => {
    useLoom.getState().setHistoryFilter({ projectId: 'p2', query: 'x' })
    useLoom.getState().showHistory()
    expect(useLoom.getState().historyFilter).toEqual({ query: 'x', projectId: 'p2' })
  })
})
