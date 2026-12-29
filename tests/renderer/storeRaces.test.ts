import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileContent, Host, JiraCard, Job, LoomEvent, PermissionRequest, Project, SaveResult, TranscriptEntry } from '@shared/models'
import { useDrafts } from '../../src/renderer/src/state/drafts'
import { useLoom, type OpenFile } from '../../src/renderer/src/state/store'

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)))
  return { promise, resolve, reject }
}

const initial = useLoom.getState()
const store = () => useLoom.getState()

const job = (id: string, fields: Partial<Job> = {}): Job => ({
  id,
  projectId: 'p',
  title: id,
  titleSource: 'auto',
  kind: 'chat',
  skill: null,
  jiraKey: null,
  worktree: { root: '/w', path: '/w', branch: 'fix', baseRef: 'main' },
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
  ...fields,
})

const project = (id: string) => ({ id, name: id, hostId: null }) as Project
const text = (value: string, mtimeMs = 1): FileContent => ({ kind: 'text', text: value, mtimeMs })

let saved: Map<string, string>

/** Main's answers for a test; what a test leaves out rejects like a failed call. */
function serve(api: Record<string, Record<string, unknown>>, onEvent?: (listener: (event: LoomEvent) => void) => void) {
  const missing = () => Promise.reject(new Error('not served'))
  const loom = new Proxy(
    { onEvent },
    {
      get: (target, space: string) =>
        space === 'onEvent' ? target.onEvent : new Proxy(api[space] ?? {}, { get: (methods, name: string) => methods[name] ?? missing }),
    },
  )
  ;(globalThis as { window?: unknown }).window = { loom, confirm: () => true }
}

beforeEach(() => {
  saved = new Map()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }
  serve({})
  useLoom.setState(initial, true)
  useDrafts.setState({ drafts: {}, newJob: null })
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { localStorage?: unknown }).localStorage
})

describe('loading a conversation', () => {
  const entry = (seq: number): TranscriptEntry => ({ seq, item: { kind: 'assistant', text: String(seq) } })

  it('says why it failed, keeps what came live, and retries when the job is opened again', async () => {
    const transcript = vi.fn().mockRejectedValueOnce(new Error('disk error')).mockResolvedValueOnce([entry(1), entry(2)])
    serve({ jobs: { transcript } })
    useLoom.setState({ jobs: { a: job('a') } })
    const opening = store().openJob('a')
    store().apply({ type: 'item', jobId: 'a', entry: entry(2) })
    await opening
    expect(store().transcripts.a!.map(({ seq, item }) => [seq, item.kind])).toEqual([
      [-1, 'error'],
      [2, 'assistant'],
    ])
    await store().openJob('a')
    expect(store().transcripts.a).toEqual([entry(1), entry(2)])
    await store().openJob('a')
    expect(transcript).toHaveBeenCalledTimes(2)
  })

  it('stores nothing for a job deleted meanwhile', async () => {
    const reply = deferred<TranscriptEntry[]>()
    serve({ jobs: { transcript: () => reply.promise } })
    useLoom.setState({ jobs: { a: job('a') } })
    const opening = store().openJob('a')
    store().apply({ type: 'job-removed', jobId: 'a' })
    reply.resolve([entry(1)])
    await opening
    expect(store().transcripts).toEqual({})
  })
})

describe('the unread mark', () => {
  let focused: boolean
  const markRead = vi.fn(() => Promise.resolve())
  const ended = (id: string) => store().apply({ type: 'job', job: job(id, { lastOutcome: 'done', unread: true }) })

  beforeEach(() => {
    focused = true
    ;(globalThis as { document?: unknown }).document = { hasFocus: () => focused }
    markRead.mockClear()
    serve({ jobs: { markRead, transcript: () => Promise.resolve([]) } })
    useLoom.setState({ jobs: { a: job('a'), b: job('b') }, projects: [{ id: 'p' } as Project] })
  })

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document
  })

  it('never shows on a job that ends before your eyes', async () => {
    await store().openJob('a')
    ended('a')
    expect(store().jobs.a!.unread).toBe(false)
    expect(markRead).toHaveBeenCalledExactlyOnceWith('a')
  })

  it('stays on one that ends elsewhere, or with the window in the background, until it is opened', async () => {
    await store().openJob('a')
    ended('b')
    focused = false
    ended('a')
    expect([store().jobs.a!.unread, store().jobs.b!.unread]).toEqual([true, true])
    expect(markRead).not.toHaveBeenCalled()
    await store().openJob('b')
    expect(markRead).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('counts Watch as looking only at the jobs it shows', () => {
    useLoom.setState({ tabs: [{ kind: 'watch' }], activeTab: 'watch', homeOpen: false, watched: ['a'] })
    ended('a')
    ended('b')
    expect([store().jobs.a!.unread, store().jobs.b!.unread]).toEqual([false, true])
    store().showHome()
    ended('a')
    expect(store().jobs.a!.unread).toBe(true)
  })
})

describe('a deleted job', () => {
  it('leaves nothing behind and shows the tab next to it', () => {
    saved.set('loom.watch', '["a","b"]')
    useLoom.setState({
      jobs: { a: job('a'), b: job('b') },
      tabs: [
        { kind: 'job', jobId: 'a' },
        { kind: 'job', jobId: 'b' },
      ],
      activeTab: 'job:a',
      activeJobId: 'a',
      homeOpen: false,
      streaming: { a: 'half', b: 'x' },
      workSelection: { a: { pane: 'changes', path: 'x.ts', oldPath: null } },
      pendingChoices: { a: { mode: 'plan' } },
      permissions: { r1: { id: 'r1', jobId: 'a' } as PermissionRequest, r2: { id: 'r2', jobId: 'b' } as PermissionRequest },
      watched: ['a', 'b'],
    })
    useDrafts.getState().update('job:a', () => ({ text: 'unsent' }))
    store().apply({ type: 'job-removed', jobId: 'a' })
    expect(store()).toMatchObject({
      streaming: { b: 'x' },
      workSelection: {},
      pendingChoices: {},
      permissions: { r2: { jobId: 'b' } },
      watched: ['b'],
      activeTab: 'job:b',
      activeJobId: 'b',
      homeOpen: false,
    })
    expect(Object.keys(store().permissions)).toEqual(['r2'])
    expect(saved.get('loom.watch')).toBe('["b"]')
    expect(useDrafts.getState().drafts).toEqual({})
  })

  it('goes Home when its tab was the last one', () => {
    useLoom.setState({ jobs: { a: job('a') }, tabs: [{ kind: 'job', jobId: 'a' }], activeTab: 'job:a', activeJobId: 'a', homeOpen: false })
    store().apply({ type: 'job-removed', jobId: 'a' })
    expect(store()).toMatchObject({ tabs: [], activeTab: null, activeJobId: null, homeOpen: true })
  })

  it("goes Home when a removed project's empty chat was the last tab", () => {
    useLoom.setState({ projects: [project('p')], tabs: [{ kind: 'chat', projectId: 'p' }], activeTab: 'chat:p', homeOpen: false })
    store().apply({ type: 'projects', lists: { projects: [], roots: [], general: [] } })
    expect(store()).toMatchObject({ tabs: [], activeTab: null, homeOpen: true })
  })
})

describe('the Work pane lists', () => {
  it("load when a job opens, or when the pane is shown, and not for a general chat", async () => {
    const changes = vi.fn().mockResolvedValue([])
    serve({ jobs: { changes, transcript: () => Promise.resolve([]) }, projects: { changes } })
    useLoom.setState({
      jobs: { a: job('a'), b: job('b'), g: job('g', { projectId: 'general', worktree: null }) },
      generalProjects: [project('general')],
      workPaneOpen: true,
    })
    await store().openJob('g')
    expect(changes).not.toHaveBeenCalled()
    await store().openJob('a')
    await vi.waitFor(() => expect(store().changes['job:a']).toEqual({ status: 'ready', files: [] }))
    store().toggleWorkPane()
    await store().openJob('b')
    expect(changes).toHaveBeenCalledTimes(1)
    store().toggleWorkPane()
    await vi.waitFor(() => expect(store().changes['job:b']).toEqual({ status: 'ready', files: [] }))
  })

  it('are read again when asked for during a read, which may have started too early', async () => {
    const replies = [deferred<{ path: string }[]>(), deferred<{ path: string }[]>()]
    const lists = [deferred<unknown>(), deferred<unknown>()]
    let changeReads = 0
    let fileReads = 0
    serve({ jobs: { changes: () => replies[changeReads++]!.promise }, files: { list: () => lists[fileReads++]!.promise } })
    useLoom.setState({ jobs: { a: job('a') } })
    const scope = { kind: 'job' as const, id: 'a' }
    const changes = store().loadChanges(scope)
    const files = store().loadFiles(scope)
    void store().loadChanges(scope)
    void store().loadChanges(scope)
    void store().loadFiles(scope)
    replies[0]!.resolve([])
    lists[0]!.resolve({ files: [], truncated: false })
    await vi.waitFor(() => expect([changeReads, fileReads]).toEqual([2, 2]))
    replies[1]!.resolve([{ path: 'new.ts' }])
    lists[1]!.resolve({ files: ['new.ts'], truncated: false })
    await Promise.all([changes, files])
    expect(store().changes['job:a']).toMatchObject({ status: 'ready', files: [{ path: 'new.ts' }] })
    expect(store().files['job:a']).toMatchObject({ status: 'ready', list: { files: ['new.ts'] } })
    expect([changeReads, fileReads]).toEqual([2, 2])
  })
})

describe('the Work pane file', () => {
  let reads: { path: string; reply: ReturnType<typeof deferred<FileContent>> }[]
  let writes: { path: string; text: string; mtimeMs: number; reply: ReturnType<typeof deferred<SaveResult>> }[]
  const shown = () => store().openFiles['work:a'] as Extract<OpenFile, { status: 'text' }>

  beforeEach(() => {
    reads = []
    writes = []
    serve({
      files: {
        read: (_scope: unknown, path: string) => {
          const reply = deferred<FileContent>()
          reads.push({ path, reply })
          return reply.promise
        },
        write: (_scope: unknown, path: string, value: string, mtimeMs: number) => {
          const reply = deferred<SaveResult>()
          writes.push({ path, text: value, mtimeMs, reply })
          return reply.promise
        },
      },
    })
    useLoom.setState({
      jobs: { a: job('a') },
      tabs: [{ kind: 'job', jobId: 'a' }],
      activeTab: 'job:a',
      workSelection: { a: { pane: 'files', path: null, oldPath: null } },
    })
  })

  const open = async (path: string, value: string) => {
    const picking = store().selectWorkFile('a', path, null)
    reads.at(-1)!.reply.resolve(text(value))
    await picking
  }

  it('shows the last one picked, whichever read ends last', async () => {
    const first = store().selectWorkFile('a', 'one.ts', null)
    const second = store().selectWorkFile('a', 'two.ts', null)
    reads[1]!.reply.resolve(text('two'))
    reads[0]!.reply.resolve(text('one'))
    await Promise.all([first, second])
    expect(shown()).toMatchObject({ path: 'two.ts', text: 'two' })
  })

  it('stays closed when its read ends after the tab closed, and opens again from the list', async () => {
    const picking = store().selectWorkFile('a', 'one.ts', null)
    store().closeTab('job:a')
    reads[0]!.reply.resolve(text('one'))
    await picking
    expect(store().openFiles).toEqual({})
    expect(store().workSelection).toEqual({})
  })

  it('can be picked again after it failed to open', async () => {
    const picking = store().selectWorkFile('a', 'one.ts', null)
    reads[0]!.reply.reject(new Error('busy'))
    await picking
    expect(store().openFiles['work:a']).toMatchObject({ status: 'error', message: 'busy' })
    await open('one.ts', 'one')
    expect(shown().text).toBe('one')
  })

  it("keeps what's typed while a reload runs, and its place when nothing changed", async () => {
    await open('one.ts', 'one')
    const version = shown().version
    const same = store().reloadFile('work:a')
    reads[1]!.reply.resolve(text('one', 2))
    await same
    expect(shown()).toMatchObject({ version, mtimeMs: 2 })

    const late = store().reloadFile('work:a')
    store().editFile('work:a', 'one, edited')
    reads[2]!.reply.resolve(text("claude's", 3))
    await late
    expect(shown()).toMatchObject({ text: 'one, edited', saved: 'one', version })
  })

  it('takes the newest of two reloads', async () => {
    await open('one.ts', 'one')
    const older = store().reloadFile('work:a')
    const newer = store().reloadFile('work:a')
    reads[2]!.reply.resolve(text('newest'))
    reads[1]!.reply.resolve(text('older'))
    await Promise.all([older, newer])
    expect(shown().text).toBe('newest')
  })

  it('saves one at a time, the second with what was typed meanwhile', async () => {
    await open('one.ts', 'one')
    store().editFile('work:a', 'v1')
    const saving = store().saveFile('work:a')
    store().editFile('work:a', 'v2')
    void store().saveFile('work:a')
    expect(writes).toHaveLength(1)
    writes[0]!.reply.resolve({ ok: true, mtimeMs: 5 })
    await vi.waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1]).toMatchObject({ text: 'v2', mtimeMs: 5 })
    writes[1]!.reply.resolve({ ok: true, mtimeMs: 6 })
    await saving
    expect(shown()).toMatchObject({ text: 'v2', saved: 'v2', mtimeMs: 6, conflict: false })
  })

  it("doesn't put a save's result on another file picked meanwhile", async () => {
    await open('one.ts', 'one')
    store().editFile('work:a', 'one!')
    const saving = store().saveFile('work:a')
    await open('two.ts', 'two')
    writes[0]!.reply.resolve({ ok: true, mtimeMs: 9 })
    await saving
    expect(shown()).toMatchObject({ path: 'two.ts', saved: 'two', mtimeMs: 1 })
  })

  it("says why a save failed and clears it once one works", async () => {
    await open('one.ts', 'one')
    store().editFile('work:a', 'one!')
    const failing = store().saveFile('work:a')
    writes[0]!.reply.reject(new Error("Error invoking remote method 'files.write': Error: Disk full"))
    await failing
    expect(shown()).toMatchObject({ text: 'one!', saved: 'one', saveError: 'Disk full' })
    const working = store().saveFile('work:a')
    writes[1]!.reply.resolve({ ok: true, mtimeMs: 2 })
    await working
    expect(shown().saveError).toBeUndefined()
    expect(shown().saved).toBe('one!')
  })
})

describe('the Work pane diff', () => {
  it('keeps its place after a reload that changed nothing, and your edits after one that did', async () => {
    const replies: ReturnType<typeof deferred<unknown>>[] = []
    const read = () => {
      const reply = deferred<unknown>()
      replies.push(reply)
      return reply.promise
    }
    serve({ compare: { read } })
    useLoom.setState({ jobs: { a: job('a') }, tabs: [{ kind: 'job', jobId: 'a' }], activeTab: 'job:a' })
    const sides = (after: string) => ({ before: { kind: 'text', text: 'old' }, after: { kind: 'text', text: after, mtimeMs: 1 } })
    const picking = store().selectWorkFile('a', 'x.ts', null)
    replies[0]!.resolve(sides('new'))
    await picking
    const same = store().reloadCompare('work:a')
    replies[1]!.resolve(sides('new'))
    await same
    expect(store().compares['work:a']).toMatchObject({ version: 0 })
    const late = store().reloadCompare('work:a')
    store().editCompare('work:a', 'mine')
    replies[2]!.resolve(sides('theirs'))
    await late
    expect(store().compares['work:a']).toMatchObject({ text: 'mine', saved: 'new', version: 0 })
  })
})

describe('the first change', () => {
  const change = (path: string) => ({ path, oldPath: null, status: 'modified', additions: 1, deletions: 0, patch: path })

  it('shows by itself when the list is read, and never replaces a picked file', async () => {
    let files = [change('b.ts')]
    const read = vi.fn().mockResolvedValue({ before: { kind: 'missing' }, after: { kind: 'text', text: 'x', mtimeMs: 1 } })
    serve({ jobs: { changes: () => Promise.resolve(files), transcript: () => Promise.resolve([]) }, compare: { read } })
    useLoom.setState({ jobs: { a: job('a') }, workPaneOpen: true, workSelection: {}, compares: {}, changes: {} })
    await store().openJob('a')
    await vi.waitFor(() => expect(store().compares['work:a']).toMatchObject({ path: 'b.ts', status: 'ready' }))
    files = [change('a.ts'), change('b.ts')]
    await store().loadChanges({ kind: 'job', id: 'a' })
    expect(store().workSelection['a']).toMatchObject({ path: 'b.ts' })
    // Even when Claude has undone its changes in it.
    files = [change('a.ts')]
    await store().loadChanges({ kind: 'job', id: 'a' })
    expect(store().workSelection['a']).toMatchObject({ path: 'b.ts' })
  })

  it('waits while the Files list shows', async () => {
    serve({ jobs: { changes: () => Promise.resolve([change('a.ts')]) } })
    useLoom.setState({
      jobs: { a: job('a') },
      activeJobId: 'a',
      workPaneOpen: true,
      workSelection: { a: { pane: 'files', path: null, oldPath: null } },
    })
    await store().loadChanges({ kind: 'job', id: 'a' })
    expect(store().workSelection['a']).toMatchObject({ pane: 'files', path: null })
  })
})

describe('Jira cards', () => {
  const card = (key: string) => ({ key, status: 'To Do', stage: 'todo' }) as JiraCard
  let replies: ReturnType<typeof deferred<JiraCard[]>>[]
  let asked: boolean[]

  beforeEach(() => {
    replies = []
    asked = []
    const cards = (refresh: boolean) => {
      const reply = deferred<JiraCard[]>()
      asked.push(refresh)
      replies.push(reply)
      return reply.promise
    }
    serve({ jira: { cards, disconnect: () => Promise.resolve({ state: 'disconnected' }) } })
  })

  it('are read again after a refresh asked for during a load', async () => {
    const first = store().loadJiraCards(false)
    const second = store().loadJiraCards(true)
    replies[0]!.resolve([card('OLD-1')])
    await vi.waitFor(() => expect(asked).toEqual([false, true]))
    replies[1]!.resolve([card('NEW-1')])
    await Promise.all([first, second])
    expect(store()).toMatchObject({ jiraBusy: false, jiraCards: { status: 'ready', cards: [{ key: 'NEW-1' }] } })
  })

  it('are dropped when Jira was signed out during the load', async () => {
    const loading = store().loadJiraCards(true)
    await store().disconnectJira()
    replies[0]!.resolve([card('OLD-1')])
    await loading
    expect(store()).toMatchObject({ jiraBusy: false, jiraCards: { status: 'idle' } })
  })
})

describe('startup', () => {
  const lists = { projects: [project('p')], roots: [], general: [] }
  const choices = { model: null, effort: null, mode: 'auto' }
  const served = (jobs: () => Promise<Job[]>) => ({
    projects: { list: () => Promise.resolve(lists) },
    jobs: { list: jobs },
    permissions: { pending: () => Promise.resolve([]) },
    settings: { chatChoices: () => Promise.resolve(choices) },
    hosts: { list: () => Promise.resolve({ hosts: [], states: [] }) },
    jira: { status: () => Promise.resolve({ state: 'disconnected' }) },
    auth: { check: () => Promise.resolve({ status: 'ok' }) },
  })

  it('keeps events that arrive while the lists load', async () => {
    const jobs = deferred<Job[]>()
    let emit!: (event: LoomEvent) => void
    serve(served(() => jobs.promise), (listener) => (emit = listener))
    const starting = store().init()
    emit({ type: 'job', job: job('a', { status: 'needs-approval' }) })
    emit({ type: 'permission', request: { id: 'r', jobId: 'a' } as PermissionRequest })
    jobs.resolve([job('a', { status: 'running' })])
    await starting
    expect(store().jobs.a!.status).toBe('needs-approval')
    expect(Object.keys(store().permissions)).toEqual(['r'])
    emit({ type: 'job', job: job('a', { status: 'idle' }) })
    expect(store().jobs.a!.status).toBe('idle')
  })

  it("says why when the lists can't load, and works after a retry", async () => {
    const jobs = vi.fn().mockRejectedValueOnce(new Error('database is locked')).mockResolvedValueOnce([job('a')])
    const listen = vi.fn()
    serve(served(jobs), listen)
    await store().init()
    expect(store().loadError).toBe('database is locked')
    await store().loadApp()
    expect(store()).toMatchObject({ loadError: null, auth: { status: 'ok' }, jobs: { a: { id: 'a' } } })
    expect(listen).toHaveBeenCalledTimes(1)
  })

  it("shows a login check that couldn't run instead of checking forever", async () => {
    await store().checkAuth()
    expect(store().auth).toEqual({ status: 'error', message: 'not served' })
  })

  it("keeps a workspace's state that changes while the Coder CLI answers", async () => {
    const coder = deferred<unknown>()
    serve({
      hosts: { list: () => Promise.resolve({ hosts: [{ id: 'h' } as Host], states: [{ hostId: 'h', connection: 'connecting', message: null }] }) },
      coder: { status: () => coder.promise },
    })
    const loading = store().loadHosts()
    await vi.waitFor(() => expect(store().hosts).toHaveLength(1))
    useLoom.setState({ auths: { h: { status: 'checking' } } })
    store().apply({ type: 'host', state: { hostId: 'h', connection: 'connected', message: null } })
    coder.resolve({ state: 'ready' })
    await loading
    expect(store()).toMatchObject({ coder: { state: 'ready' }, hostStates: { h: { connection: 'connected' } } })
  })
})

describe('chats and forms not started yet', () => {
  it('keeps what was typed while a chat started, and drops a closed one', async () => {
    const created = deferred<Job>()
    serve({ jobs: { create: () => created.promise, transcript: () => Promise.resolve([]) } })
    useLoom.setState({ projects: [project('p')] })
    store().newChat('p')
    const starting = store().startChat('p', 'Hi')
    useDrafts.getState().update('chat:p', () => ({ text: 'one more' }))
    created.resolve(job('a'))
    await starting
    expect(useDrafts.getState().drafts['job:a']?.text).toBe('one more')
    store().newChat('p')
    useDrafts.getState().update('chat:p', () => ({ text: 'never mind' }))
    store().closeTab('chat:p')
    expect(Object.keys(useDrafts.getState().drafts)).toEqual(['job:a'])
  })

  it("keeps a newer event's job over the reply that created it", async () => {
    const created = deferred<Job>()
    serve({ jobs: { create: () => created.promise, transcript: () => Promise.resolve([]) } })
    const starting = store().startChat('p', 'Hi')
    store().apply({ type: 'job', job: job('a', { status: 'failed', updatedAt: 9 }) })
    created.resolve(job('a', { status: 'running', updatedAt: 5 }))
    await starting
    expect(store().jobs.a!.status).toBe('failed')
  })
})

describe('other state', () => {
  it('writes a new standup on the next day, and never posts yesterday’s', async () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 5, 23, 0), toFake: ['Date'] })
    let count = 0
    const send = vi.fn()
    serve({
      standup: { project: () => Promise.resolve('s') },
      skills: { list: () => Promise.resolve([{ name: 'scrum:daily' }]) },
      jobs: { create: () => Promise.resolve(job(`standup-${++count}`)), send },
    })
    await store().ensureStandup()
    await store().ensureStandup()
    expect(count).toBe(1)
    useLoom.setState({ standupDraft: '*Today*' })
    vi.setSystemTime(new Date(2026, 0, 6, 9, 0))
    await store().postStandup()
    expect(send).not.toHaveBeenCalled()
    expect(store().standupPost).toMatchObject({ status: 'not-posted', message: expect.stringContaining('earlier day') })
    await store().ensureStandup()
    expect(store()).toMatchObject({ standupJobId: 'standup-2', standupDraft: null, standupPost: null })
  })

  it('starts a Watch toggle from the shown jobs when the picked ones are all gone', () => {
    useLoom.setState({ jobs: { a: job('a'), b: job('b') }, projects: [project('p')], watched: ['gone'] })
    store().toggleWatch('a')
    expect(store().watched).toEqual(['b'])
  })

  it('says a conversation is loading until it has been read', async () => {
    const read = deferred<TranscriptEntry[]>()
    serve({ jobs: { transcript: () => read.promise } })
    const opened = store().openJob('a')
    expect(store().loadingTranscripts).toEqual({ a: true })
    read.reject(new Error('disk'))
    await opened
    expect(store().loadingTranscripts).toEqual({})
  })

  it('asks once for a retry while one is on its way, and again after it failed', async () => {
    const answer = deferred<void>()
    const retry = vi.fn(() => answer.promise)
    serve({ jobs: { retry } })
    const first = store().retry('a')
    await store().retry('a')
    expect(retry).toHaveBeenCalledTimes(1)
    answer.reject(new Error('gone'))
    await expect(first).rejects.toThrow('gone')
    expect(store().retrying).toEqual({})
  })

  it("reads a repo again after it couldn't be read", async () => {
    const repo = vi.fn().mockRejectedValueOnce(new Error('stopped')).mockResolvedValue({ branch: 'main', changed: 0 })
    serve({ projects: { repo } })
    await store().loadRepo('p')
    expect(store().repos.p).toEqual({ status: 'ready', repo: null, failed: true })
    await store().loadRepo('p')
    await store().loadRepo('p')
    expect(store().repos.p).toEqual({ status: 'ready', repo: { branch: 'main', changed: 0 } })
    expect(repo).toHaveBeenCalledTimes(2)
  })

  it('removes a workspace whose picker was left while it was being added', async () => {
    const added = deferred<Host>()
    const remove = vi.fn().mockResolvedValue(undefined)
    serve({ hosts: { add: () => added.promise, remove } })
    store().showLocationPicker('project')
    const adding = store().addPickerHost('me/dev', null)
    store().showBoard()
    added.resolve({ id: 'h', label: 'dev' } as Host)
    await adding
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith('h'))
    await vi.waitFor(() => expect(store().hosts).toEqual([]))
  })
})
