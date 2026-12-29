import { beforeEach, describe, expect, it } from 'vitest'
import type { LoomDatabase } from '../../../src/main/db/LoomDatabase'
import { JobStore } from '../../../src/main/jobs/JobStore'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { memoryDatabase } from '../../fixtures'

describe('JobStore', () => {
  let database: LoomDatabase
  let store: JobStore
  let projectId: string
  let clock: number

  beforeEach(() => {
    database = memoryDatabase()
    clock = 1000
    store = new JobStore(database, () => clock)
    projectId = new ProjectStore(database).add('/work/app').id
  })

  const newJob = () => store.create({ projectId, title: 'Fix login', kind: 'chat', skill: null, mode: 'auto' })

  it('creates an idle job with no session yet', () => {
    const job = newJob()
    expect(job).toMatchObject({ title: 'Fix login', status: 'idle', sessionId: null, costUsd: 0, createdAt: 1000 })
    expect(store.get(job.id)).toEqual(job)
  })

  it('stores the turn start and outcome', () => {
    const job = newJob()
    expect(job).toMatchObject({ turnStartedAt: null, lastOutcome: null })
    store.update(job.id, { turnStartedAt: 5, lastOutcome: 'done' })
    expect(store.get(job.id)).toMatchObject({ turnStartedAt: 5, lastOutcome: 'done' })
  })

  it('marks interrupted jobs as stopped', () => {
    const running = newJob()
    store.update(running.id, { status: 'running' })
    const finished = newJob()
    store.update(finished.id, { lastOutcome: 'done' })
    store.resetInterrupted()
    expect(store.get(running.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
    expect(store.get(finished.id)).toMatchObject({ status: 'idle', lastOutcome: 'done' })
  })

  it('keeps the Jira key a job was started from', () => {
    const job = store.create({ projectId, title: 'APP-1 Fix', kind: 'chat', skill: null, jiraKey: 'APP-1', mode: 'auto' })
    expect(store.get(job.id)?.jiraKey).toBe('APP-1')
    expect(newJob().jiraKey).toBeNull()
  })

  it("stores where a job's title came from, auto unless given", () => {
    expect(newJob().titleSource).toBe('auto')
    const job = store.create({ projectId, title: 'Notes', kind: 'chat', skill: null, mode: 'auto', titleSource: 'user' })
    expect(store.get(job.id)?.titleSource).toBe('user')
    store.update(job.id, { title: 'Release notes', titleSource: 'ai' })
    expect(store.get(job.id)).toMatchObject({ title: 'Release notes', titleSource: 'ai' })
    database.db.prepare("UPDATE jobs SET title_source = 'robot' WHERE id = ?").run(job.id)
    expect(store.get(job.id)?.titleSource).toBe('auto')
  })

  it('keeps the worktree a job runs in', () => {
    const worktree = { root: '/wt/x', path: '/wt/x', branch: 'x', baseRef: 'abc' }
    const job = store.create({ projectId, title: 'X', kind: 'chat', skill: null, worktree, mode: 'auto' })
    expect(store.get(job.id)?.worktree).toEqual(worktree)
    expect(newJob().worktree).toBeNull()
  })

  it('stores the model, effort and mode a job runs with', () => {
    const plain = newJob()
    expect(plain).toMatchObject({ model: null, effort: null, mode: 'auto' })
    expect(store.get(plain.id)?.mode).toBe('auto')
    const job = store.create({ projectId, title: 'x', kind: 'chat', skill: null, model: 'opus', effort: 'high', mode: 'plan' })
    expect(store.get(job.id)).toMatchObject({ model: 'opus', effort: 'high', mode: 'plan' })
    store.update(job.id, { model: null, effort: 'low', mode: 'auto' })
    expect(store.get(job.id)).toMatchObject({ model: null, effort: 'low', mode: 'auto' })
  })

  it('always stores a concrete mode', () => {
    const job = store.create({ projectId, title: 'x', kind: 'chat', skill: null, mode: 'acceptEdits' })
    expect({ ...database.db.prepare('SELECT mode FROM jobs WHERE id = ?').get(job.id) }).toEqual({ mode: 'acceptEdits' })
    // @ts-expect-error A job is always created with a mode.
    expect(() => store.create({ projectId, title: 'y', kind: 'chat', skill: null })).toThrow('A job needs a mode')
  })

  it('reads an unknown stored effort or mode as none', () => {
    const job = newJob()
    database.db.prepare("UPDATE jobs SET effort = 'huge', mode = 'bypassPermissions' WHERE id = ?").run(job.id)
    expect(store.get(job.id)).toMatchObject({ effort: null, mode: null })
  })

  it('updates only the given fields and bumps updatedAt', () => {
    const job = newJob()
    clock = 2000
    const updated = store.update(job.id, { status: 'running', sessionId: 's-1' })
    expect(updated).toMatchObject({ status: 'running', sessionId: 's-1', title: 'Fix login', updatedAt: 2000 })
  })

  it('lists the most recently updated job first', () => {
    const a = newJob()
    clock = 2000
    const b = newJob()
    clock = 3000
    store.update(a.id, { status: 'running' })
    expect(store.list().map((j) => j.id)).toEqual([a.id, b.id])
  })

  it('numbers transcript entries per job in order', () => {
    const a = newJob()
    const b = newJob()
    expect(store.appendItem(a.id, { kind: 'user', text: 'hi' }).seq).toBe(1)
    expect(store.appendItem(a.id, { kind: 'assistant', text: 'hello' }).seq).toBe(2)
    expect(store.appendItem(b.id, { kind: 'user', text: 'other' }).seq).toBe(1)
    expect(store.transcript(a.id)).toEqual([
      { seq: 1, item: { kind: 'user', text: 'hi' } },
      { seq: 2, item: { kind: 'assistant', text: 'hello' } },
    ])
  })

  it('resets jobs that were mid-turn when the app quit', () => {
    const running = newJob()
    const failed = newJob()
    store.update(running.id, { status: 'running' })
    store.update(failed.id, { status: 'failed' })
    store.resetInterrupted()
    expect(store.get(running.id)?.status).toBe('idle')
    expect(store.get(failed.id)?.status).toBe('failed')
  })

  it('deletes a job and its transcript', () => {
    const job = newJob()
    store.appendItem(job.id, { kind: 'user', text: 'hi' })
    store.remove(job.id)
    expect(store.get(job.id)).toBeNull()
    expect(store.transcript(job.id)).toEqual([])
  })

  it('deletes jobs with their project', () => {
    const job = newJob()
    new ProjectStore(database).remove(projectId)
    expect(store.get(job.id)).toBeNull()
  })

  it('stores a list of items in order, or none when one cannot be stored', () => {
    const job = newJob()
    store.appendItems(job.id, [{ kind: 'user', text: 'a' }, { kind: 'assistant', text: 'b' }])
    expect(store.transcript(job.id).map((entry) => entry.seq)).toEqual([1, 2])
    const broken = { kind: 'user', text: 1n } as never
    expect(() => store.appendItems(job.id, [{ kind: 'user', text: 'c' }, broken])).toThrow()
    expect(store.transcript(job.id)).toHaveLength(2)
  })

  it('refuses to update a job that is gone', () => {
    expect(() => store.update('nope', { title: 'x' })).toThrow('not found')
  })

  describe('search', () => {
    const said = (...texts: string[]) => {
      const job = newJob()
      store.appendItems(job.id, texts.map((text) => ({ kind: 'user', text })))
      return job.id
    }
    const found = (query: string, project: string | null = null) => store.search(query, project).map((match) => match.jobId)
    const indexed = () => {
      database.db.exec("INSERT INTO chat_search (chat_search, rank) VALUES ('integrity-check', 1)")
      return (database.db.prepare('SELECT COUNT(*) AS n FROM chat_search').get() as { n: number }).n
    }

    it('finds what you and Claude said, but not tool calls, their results or errors', () => {
      const job = newJob()
      store.appendItem(job.id, { kind: 'user', text: 'fix the parser' })
      store.appendItem(job.id, { kind: 'tool-use', id: 't', name: 'Read', input: { text: 'zebra' } })
      store.appendItem(job.id, { kind: 'tool-result', toolUseId: 't', text: 'zebra', isError: false })
      store.appendItem(job.id, { kind: 'error', message: 'zebra' })
      store.appendItem(job.id, { kind: 'assistant', text: 'The tokenizer was wrong' })
      expect(found('parser')).toEqual([job.id])
      expect(found('tokenizer')).toEqual([job.id])
      expect(found('zebra')).toEqual([])
    })

    it('needs every word in one message, the last one as a prefix, ignoring case and accents', () => {
      const job = said('Déployer the payment service')
      said('payment', 'service')
      expect(found('payment SERV')).toEqual([job])
      expect(found('deployer')).toEqual([job])
      expect(found('pay service')).toEqual([])
    })

    it('returns the best message of each job, with where the words are', () => {
      const job = said('a long remark that mentions the cache once among many other words about nothing', 'cache')
      expect(store.search('cache', null)).toEqual([{ jobId: job, snippet: 'cache', matches: [[0, 5]], message: 2 }])
    })

    it('takes any input as words, never as search syntax', () => {
      const job = said('C++ says "hello" - a*b (OR) NEAR text:x ^y')
      for (const query of ['C++', '"hello', 'hello"', '"hello" - a*b', 'a*', '(OR) NEAR', 'text:x', '^y', '- hello', 'hel\0lo hel']) {
        expect(() => found(query), query).not.toThrow()
      }
      expect(found('C++')).toEqual([job])
      expect(found('"hello" - a*b (OR')).toEqual([job])
      expect(found('NOT hello')).toEqual([])
      expect(found('--')).toEqual([])
      expect(found(' ')).toEqual([])
      expect(() => found('word '.repeat(5000))).not.toThrow()
    })

    it('lists the most recently updated jobs first, at most 100', () => {
      const ids = Array.from({ length: 101 }, () => (clock++, said('needle')))
      expect(found('needle')).toEqual(ids.reverse().slice(0, 100))
    })

    it('leaves out hidden projects, keeps general chats, and narrows to one project', () => {
      const projects = new ProjectStore(database)
      const inProject = (id: string) => {
        const job = store.create({ projectId: id, title: 'x', kind: 'chat', skill: null, mode: 'auto' })
        store.appendItem(job.id, { kind: 'assistant', text: 'needle' })
        return job.id
      }
      const visible = inProject(projectId)
      const generalId = projects.generalProject('/work', null).id
      const general = inProject(generalId)
      inProject(projects.hiddenProject('/data/standup').id)
      expect(found('needle').sort()).toEqual([visible, general].sort())
      expect(found('needle', generalId)).toEqual([general])
    })

    it('forgets a deleted job, and those of a deleted project', () => {
      const gone = said('needle')
      const kept = said('needle')
      store.remove(gone)
      expect(found('needle')).toEqual([kept])
      expect(indexed()).toBe(1)
      new ProjectStore(database).remove(projectId)
      expect(indexed()).toBe(0)
    })
  })
})
