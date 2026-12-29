import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoomServices } from '../../src/main/LoomServices'
import type { SessionTitle } from '../../src/main/agent/SessionTitles'
import { machineTools } from '../../src/main/machines/MachineRegistry'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'
import { FakeTitles, flush, machine, machinesFor, oneTurn } from '../fixtures/services'

describe('LoomServices job titles', () => {
  let repo: ReturnType<typeof tempRepo>
  let host: FakeHost
  let titles: FakeTitles
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>

  beforeEach(async () => {
    repo = tempRepo()
    host = new FakeHost()
    host.folder = repo.path
    titles = new FakeTitles()
    const database = memoryDatabase()
    services = new LoomServices({
      database,
      queryFn: fakeQuery({ messages: oneTurn }).queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      titles,
      ...machinesFor(database, machineTools(machine, tmpdir())),
    })
    handlers = services.handlers()
    await handlers['projects.add']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
  })

  const projectId = () => services.projects.list()[0]!.id
  const chat = (input: { title?: string; jiraKey?: string } = {}) =>
    handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Fix the login bug', ...input })
  const jobEvents = (jobId: string) =>
    host.events.flatMap((event) => (event.type === 'job' && event.job.id === jobId ? [event.job] : []))

  /** The job's turn is over and the title read that follows it has been handled. */
  const turnDone = async (jobId: string) => {
    await vi.waitFor(() => expect(services.jobs.get(jobId)?.lastOutcome).toBe('done'))
    await flush()
  }

  it("takes Claude Code's title for the session when a turn ends, and tells the window", async () => {
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    const job = await chat()
    await turnDone(job.id)
    expect(titles.reads).toHaveLength(1)
    expect(titles.reads[0]!.job).toMatchObject({ id: job.id, sessionId: 's-1' })
    expect(titles.reads[0]!.context).toEqual({ cwd: repo.path, machine: null })
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
    expect(jobEvents(job.id).at(-1)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
  })

  it('takes a title the user set in Claude Code as a user title', async () => {
    titles.next = () => Promise.resolve({ title: 'Auth work', source: 'user' })
    const job = await chat()
    await turnDone(job.id)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Auth work', titleSource: 'user' })
  })

  it('leaves the title alone when Claude Code has none, or the same one', async () => {
    const job = await chat()
    await turnDone(job.id)
    expect(titles.reads).toHaveLength(1)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Fix the login bug', titleSource: 'auto' })
    services.jobs.update(job.id, { title: 'Login redirect fix', titleSource: 'ai' })
    const updates = vi.spyOn(services.jobs, 'update')
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    await handlers['jobs.send'](job.id, 'Again')
    await turnDone(job.id)
    expect(titles.reads).toHaveLength(2)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
    expect(updates.mock.calls.filter(([, patch]) => 'title' in patch)).toEqual([])
  })

  it('never replaces a title the user typed or one from a Jira card', async () => {
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    const typed = await chat({ title: 'Release notes' })
    const card = await chat({ title: 'APP-1 Login', jiraKey: 'APP-1' })
    await turnDone(typed.id)
    await turnDone(card.id)
    expect(titles.reads).toEqual([])
    expect(services.jobs.get(typed.id)).toMatchObject({ title: 'Release notes', titleSource: 'user' })
    expect(services.jobs.get(card.id)).toMatchObject({ title: 'APP-1 Login', titleSource: 'jira' })
  })

  it('keeps a rename made while the title was being read', async () => {
    let answer: (title: SessionTitle) => void = () => {}
    titles.next = () => new Promise((resolve) => (answer = resolve))
    const job = await chat()
    await turnDone(job.id)
    expect(titles.reads).toHaveLength(1)
    await handlers['jobs.rename'](job.id, 'My name')
    answer({ title: 'Login redirect fix', source: 'ai' })
    await flush()
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'My name', titleSource: 'user' })
  })

  it('keeps the title, without an error, when the read fails', async () => {
    titles.next = () => Promise.reject(new Error('EACCES'))
    const job = await chat()
    await turnDone(job.id)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Fix the login bug', titleSource: 'auto' })
    expect(services.jobs.transcript(job.id).map((entry) => entry.item.kind)).not.toContain('error')
  })

  it("renames a job: trimmed, as the user's title, passed on to Claude Code for a local session", async () => {
    const job = await chat()
    await turnDone(job.id)
    const renamed = await handlers['jobs.rename'](job.id, '  Release notes  ')
    expect(renamed).toMatchObject({ id: job.id, title: 'Release notes', titleSource: 'user' })
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Release notes', titleSource: 'user' })
    expect(jobEvents(job.id).at(-1)).toMatchObject({ title: 'Release notes' })
    await flush()
    expect(titles.renames).toEqual([['s-1', 'Release notes', repo.path]])
  })

  it('notifies about a finished job with the job to open, and not about one you stopped', async () => {
    const job = await chat()
    await turnDone(job.id)
    expect(host.notified).toEqual([['Job finished', job.id]])
    const stopped = await chat()
    await handlers['jobs.stop'](stopped.id)
    await vi.waitFor(() => expect(services.jobs.get(stopped.id)?.lastOutcome).toBe('stopped'))
    expect(host.notified).toHaveLength(1)
  })

  it('refuses an empty title and an unknown job', async () => {
    const job = await chat()
    await expect(handlers['jobs.rename'](job.id, '   ')).rejects.toThrow('empty')
    await expect(handlers['jobs.rename']('nope', 'x')).rejects.toThrow('Job not found')
    expect(services.jobs.get(job.id)?.title).toBe('Fix the login bug')
  })

  it("renames a job that has no session yet in Loom only", async () => {
    services.shutdown()
    const job = services.jobs.create({ projectId: projectId(), title: 'Old', kind: 'chat', skill: null, mode: 'auto' })
    await handlers['jobs.rename'](job.id, 'New')
    await flush()
    expect(services.jobs.get(job.id)?.title).toBe('New')
    expect(titles.renames).toEqual([])
  })
})
