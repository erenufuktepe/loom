import { beforeEach, describe, expect, it } from 'vitest'
import type { ChatChoices, Job } from '@shared/models'
import type { LoomApi } from '../../src/shared/ipc'
import { useLoom } from '../../src/renderer/src/state/store'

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
