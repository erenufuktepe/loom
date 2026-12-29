import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalMode, ChatChoices, EffortLevel, LoomEvent } from '@shared/models'
import { PermissionBroker } from '../../../src/main/agent/PermissionBroker'
import { JobManager, type SessionContext } from '../../../src/main/jobs/JobManager'
import type { LoomDatabase } from '../../../src/main/db/LoomDatabase'
import { JobStore } from '../../../src/main/jobs/JobStore'
import { HostStore } from '../../../src/main/machines/HostStore'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { FakeSessions, ManualTimers, memoryDatabase } from '../../fixtures'

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('JobManager', () => {
  let jobs: JobStore
  let projects: ProjectStore
  let sessions: FakeSessions
  let timers: ManualTimers
  let events: LoomEvent[]
  let manager: JobManager
  let broker: PermissionBroker
  let projectId: string
  let hostId: string

  let database: LoomDatabase

  beforeEach(() => {
    database = memoryDatabase()
    hostId = new HostStore(database).add({ workspace: 'alice/dev', agent: null }).id
    jobs = new JobStore(database)
    projects = new ProjectStore(database)
    sessions = new FakeSessions()
    timers = new ManualTimers()
    events = []
    broker = new PermissionBroker({
      requested: (request) => manager.permissionChanged(request.jobId),
      resolved: (request) => manager.permissionChanged(request.jobId),
    })
    manager = new JobManager({
      jobs,
      projects,
      broker,
      createSession: sessions.factory,
      emit: (event) => events.push(event),
      maxConcurrent: 2,
      timers,
    })
    projectId = projects.add('/work/app').id
  })

  const chat = (prompt: string) => manager.create({ projectId, kind: 'chat', prompt })
  const status = (jobId: string) => jobs.get(jobId)?.status

  it('keeps attachments with a message that waits for a free slot', () => {
    const waiting = chat('c')
    sessions.last().finishTurn()
    chat('a')
    chat('b')
    const image = { mediaType: 'image/png' as const, data: 'AAAA' }
    const attachments = [{ id: '00000000-a.png', name: 'a.png', kind: 'image' as const, size: 3 }]
    manager.send(waiting.id, 'look', { attachments, images: [image], paths: ['/files/x.log'] })
    expect(status(waiting.id)).toBe('queued')
    sessions.all[1]!.finishTurn()
    expect(sessions.all[0]!.sent.at(-1)).toBe('look\n\nAttached files:\n- /files/x.log')
    expect(sessions.all[0]!.images.at(-1)).toEqual([image])
    expect(jobs.transcript(waiting.id).at(-1)?.item).toEqual({ kind: 'user', text: 'look', attachments })
  })

  it('marks a finished or failed job unread until you look at it or send again, but not one you stopped', async () => {
    const job = chat('a')
    expect(jobs.get(job.id)?.unread).toBe(false)
    sessions.last().finishTurn()
    const ended = jobs.get(job.id)!
    expect(ended.unread).toBe(true)

    events.length = 0
    manager.markRead(job.id)
    manager.markRead(job.id)
    // Its place in the lists stays.
    expect(jobs.get(job.id)).toEqual({ ...ended, unread: false })
    expect(events).toEqual([{ type: 'job', job: { ...ended, unread: false } }])

    manager.send(job.id, 'again')
    sessions.last().finishTurn()
    manager.send(job.id, 'and again')
    expect(jobs.get(job.id)?.unread).toBe(false)
    const stopped = manager.stop(job.id)
    sessions.last().finishTurn()
    await stopped
    expect(jobs.get(job.id)).toMatchObject({ lastOutcome: 'stopped', unread: false })
  })

  it('counts jobs in a turn, in the queue or with subagents still running as working', () => {
    expect(manager.workingCount()).toBe(0)
    const first = chat('a')
    chat('b')
    chat('c')
    expect(manager.workingCount()).toBe(3)
    const session = sessions.all[0]!
    session.emit({ type: 'agent-start', toolUseId: 't1', background: true })
    session.finishTurn()
    expect(status(first.id)).toBe('idle')
    expect(manager.workingCount()).toBe(3)
  })

  describe('adopt', () => {
    it('brings in a Claude Code session as an idle chat job with its conversation, opening nothing', () => {
      const job = manager.adopt({
        projectId,
        sessionId: 'outside-1',
        title: 'Flaky login test',
        titleSource: 'ai',
        items: [
          { kind: 'user', text: 'Fix the flaky login test' },
          { kind: 'assistant', text: 'Done.' },
        ],
      })
      expect(jobs.get(job.id)).toMatchObject({ kind: 'chat', sessionId: 'outside-1', title: 'Flaky login test', titleSource: 'ai', status: 'idle' })
      expect(jobs.transcript(job.id).map((entry) => entry.item.kind)).toEqual(['user', 'assistant'])
      expect(sessions.all).toHaveLength(0)
      expect(events).toContainEqual({ type: 'job', job: expect.objectContaining({ id: job.id }) })
    })

    it('continues that session on the next message', () => {
      const job = manager.adopt({ projectId, sessionId: 'outside-1', title: 'x', titleSource: 'auto', items: [] })
      manager.send(job.id, 'And the logout one')
      expect(sessions.last().config).toMatchObject({ cwd: '/work/app', resume: 'outside-1' })
    })

    it('refuses a session a job already holds', () => {
      manager.adopt({ projectId, sessionId: 'outside-1', title: 'x', titleSource: 'auto', items: [] })
      expect(() => manager.adopt({ projectId, sessionId: 'outside-1', title: 'x', titleSource: 'auto', items: [] })).toThrow(
        /already in Loom/,
      )
    })
  })

  describe('create', () => {
    it('starts a session in the project folder and sends the prompt', () => {
      const job = chat('Fix the login bug')
      expect(job.title).toBe('Fix the login bug')
      expect(status(job.id)).toBe('running')
      expect(sessions.last().config.cwd).toBe('/work/app')
      expect(sessions.last().config.resume).toBeNull()
      expect(sessions.last().sent).toEqual(['Fix the login bug'])
      expect(jobs.transcript(job.id)[0]?.item).toEqual({ kind: 'user', text: 'Fix the login bug' })
    })

    it('records the Jira card a job came from', () => {
      const job = manager.create({ projectId, kind: 'chat', prompt: 'Work on APP-1', jiraKey: ' APP-1 ' })
      expect(job.jiraKey).toBe('APP-1')
    })

    it("records where a job's title came from: the Jira card, a typed title, else the first message", () => {
      const card = manager.create({ projectId, kind: 'chat', prompt: 'Go', title: 'APP-1 Login', jiraKey: 'APP-1' })
      const typed = manager.create({ projectId, kind: 'chat', prompt: 'Go', title: ' Release notes ' })
      const blank = manager.create({ projectId, kind: 'chat', prompt: 'Fix the login bug', title: '  ' })
      expect([card.titleSource, typed.titleSource, blank.titleSource]).toEqual(['jira', 'user', 'auto'])
      expect(typed.title).toBe('Release notes')
      expect(jobs.get(blank.id)).toMatchObject({ title: 'Fix the login bug', titleSource: 'auto' })
    })

    it('runs a job with a worktree inside that worktree', () => {
      const worktree = { root: '/wt/app-1', path: '/wt/app-1/web', branch: 'app-1', baseRef: 'abc' }
      const job = manager.create({ projectId, kind: 'chat', prompt: 'Go' }, worktree)
      expect(job.worktree).toEqual(worktree)
      expect(sessions.last().config.cwd).toBe('/wt/app-1/web')
    })

    it('checks input without creating anything', () => {
      expect(manager.validate({ projectId, kind: 'skill', skill: 'dev:ship', prompt: 'APP-1' })).toBe('/dev:ship APP-1')
      expect(() => manager.validate({ projectId, kind: 'chat', prompt: '  ' })).toThrow('Write what')
      expect(() => manager.validate({ projectId: 'nope', kind: 'chat', prompt: 'x' })).toThrow('Project not found')
      expect(jobs.list()).toEqual([])
    })

    it('turns a skill job into a slash command', () => {
      manager.create({ projectId, kind: 'skill', skill: 'trip:plan', prompt: 'Japan in April' })
      expect(sessions.last().sent).toEqual(['/trip:plan Japan in April'])
    })

    it('runs a skill with no input as the bare command', () => {
      manager.create({ projectId, kind: 'skill', skill: 'standup', prompt: '  ' })
      expect(sessions.last().sent).toEqual(['/standup'])
    })

    it('shortens long titles', () => {
      const job = chat('x'.repeat(100))
      expect(job.title).toHaveLength(58)
      expect(job.title.endsWith('…')).toBe(true)
    })

    it('rejects an empty prompt, a skill job with no skill, and an unknown project', () => {
      expect(() => chat('   ')).toThrow()
      expect(() => manager.create({ projectId, kind: 'skill', prompt: 'x' })).toThrow()
      expect(() => manager.create({ projectId: 'nope', kind: 'chat', prompt: 'x' })).toThrow('Project not found')
    })
  })

  describe('concurrency', () => {
    it('queues turns beyond the limit and starts them as slots free up', () => {
      const a = chat('a')
      const b = chat('b')
      const c = chat('c')
      expect([status(a.id), status(b.id), status(c.id)]).toEqual(['running', 'running', 'queued'])
      expect(sessions.all).toHaveLength(2)

      sessions.all[0]!.finishTurn()
      expect(status(a.id)).toBe('idle')
      expect(status(c.id)).toBe('running')
      expect(sessions.last().sent).toEqual(['c'])
    })

    it('sends a follow-up straight into a session that is mid-turn', () => {
      const a = chat('a')
      manager.send(a.id, 'also this')
      expect(sessions.all).toHaveLength(1)
      expect(sessions.last().sent).toEqual(['a', 'also this'])
    })

    it('reuses the open session for the next turn', () => {
      const a = chat('a')
      sessions.last().finishTurn()
      manager.send(a.id, 'next')
      expect(sessions.all).toHaveLength(1)
      expect(sessions.last().sent).toEqual(['a', 'next'])
    })
  })

  describe('a session that cannot open', () => {
    /** Opens `count` sessions, then refuses. */
    const failingAfter = (count: number) =>
      new JobManager({
        jobs,
        projects,
        broker,
        createSession: (config, onEvent) => {
          if (sessions.all.length >= count) throw new Error('no claude here')
          return sessions.factory(config, onEvent)
        },
        emit: (event) => events.push(event),
        maxConcurrent: 1,
        timers,
      })

    it('fails the job with the reason and frees its slot', () => {
      const broken = failingAfter(0)
      const first = broken.create({ projectId, kind: 'chat', prompt: 'a' })
      expect(first).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
      expect(jobs.transcript(first.id).at(-1)?.item).toEqual({ kind: 'error', message: 'no claude here' })
      // With the slot leaked this one would wait in the queue for good.
      expect(broken.create({ projectId, kind: 'chat', prompt: 'b' }).status).toBe('failed')
    })

    it("doesn't disturb the job whose turn end started it from the queue", () => {
      const broken = failingAfter(1)
      const a = broken.create({ projectId, kind: 'chat', prompt: 'a' })
      const b = broken.create({ projectId, kind: 'chat', prompt: 'b' })
      expect(b.status).toBe('queued')
      expect(() => sessions.last().finishTurn()).not.toThrow()
      expect(status(a.id)).toBe('idle')
      expect(status(b.id)).toBe('failed')
    })
  })

  describe('queued follow-ups', () => {
    it('gives a started job all its waiting messages, in order, though another job waits in between', () => {
      const c = chat('c')
      sessions.last().finishTurn()
      chat('a')
      chat('b')
      manager.send(c.id, 'one')
      const d = chat('d')
      manager.send(c.id, 'two')
      sessions.all[1]!.finishTurn()
      manager.send(c.id, 'three')
      expect(sessions.all[0]!.sent).toEqual(['c', 'one', 'two', 'three'])
      expect(status(d.id)).toBe('queued')
    })
  })

  describe('a follow-up sent just as the turn ends', () => {
    it('keeps the job working, without an outcome, until it is answered', () => {
      const job = chat('a')
      const session = sessions.last()
      manager.send(job.id, 'and this')
      events.length = 0
      session.finishTurn(0, false, true)
      expect(jobs.get(job.id)).toMatchObject({ status: 'running', lastOutcome: null })
      expect(events).toEqual([])
      session.emit({ type: 'session', sessionId: 's' })
      timers.fireAll()
      expect(status(job.id)).toBe('running')
      session.finishTurn()
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'done' })
    })

    it('is answered before a session due to reopen for new choices closes', async () => {
      const job = chat('a')
      const session = sessions.last()
      await manager.setChoices(job.id, { model: null })
      manager.send(job.id, 'and this')
      session.finishTurn(0, false, true)
      expect(session.closed).toBe(false)
      session.emit({ type: 'activity', phase: 'thinking' })
      session.finishTurn()
      expect(session.closed).toBe(true)
    })

    it('ends the job after a while when no turn starts for it', () => {
      const job = chat('a')
      sessions.last().finishTurn(0, true, true)
      timers.fireAll()
      expect(jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
    })

    it('counts as stopped when you stop the job while it waits for that turn', async () => {
      const job = chat('a')
      sessions.last().finishTurn(0, false, true)
      await manager.stop(job.id)
      timers.fireAll()
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped', unread: false })
    })
  })

  describe('turns Claude Code starts by itself', () => {
    it('shows the job working again, holding a slot, until that turn ends', () => {
      const a = chat('a')
      const session = sessions.last()
      session.finishTurn()
      session.emit({ type: 'activity', phase: 'thinking' })
      expect(jobs.get(a.id)).toMatchObject({ status: 'running', lastOutcome: null })
      chat('b')
      const c = chat('c')
      expect(status(c.id)).toBe('queued')
      timers.fireAll()
      expect(session.closed).toBe(false)
      session.finishTurn()
      expect(status(a.id)).toBe('idle')
      expect(status(c.id)).toBe('running')
    })

    it('can be stopped', async () => {
      const a = chat('a')
      const session = sessions.last()
      session.finishTurn()
      session.emit({ type: 'activity', phase: 'writing' })
      await manager.stop(a.id)
      expect(session.interrupted).toBe(1)
    })
  })

  describe('streamed text', () => {
    const deltas = () => events.filter((event) => event.type === 'delta')

    it('sends text that arrives close together as one event', () => {
      const a = chat('a')
      for (const text of ['Hel', 'lo ', 'you']) sessions.last().emit({ type: 'delta', text })
      expect(deltas()).toEqual([])
      timers.fireAll()
      expect(deltas()).toEqual([{ type: 'delta', jobId: a.id, text: 'Hello you' }])
    })

    it('sends waiting text before any other event of the job', () => {
      chat('a')
      const session = sessions.last()
      events.length = 0
      session.emit({ type: 'activity', phase: 'writing' })
      session.emit({ type: 'delta', text: 'one' })
      session.emit({ type: 'activity', phase: 'tool', tool: { name: 'Bash', summary: 'ls' } })
      session.emit({ type: 'delta', text: 'two' })
      session.emit({ type: 'item', item: { kind: 'assistant', text: 'two' } })
      session.emit({ type: 'delta', text: 'three' })
      session.finishTurn()
      expect(events.map((event) => event.type)).toEqual(['activity', 'delta', 'activity', 'delta', 'item', 'delta', 'activity', 'job'])
      events.length = 0
      timers.fireAll()
      expect(deltas()).toEqual([])
    })

    it('drops waiting text with its job', () => {
      const a = chat('a')
      sessions.last().emit({ type: 'delta', text: 'one' })
      manager.remove(a.id)
      timers.fireAll()
      expect(events.at(-1)).toEqual({ type: 'job-removed', jobId: a.id })
    })
  })

  describe('session events', () => {
    it('stores the session id so a later session resumes it', () => {
      const a = chat('a')
      sessions.last().emit({ type: 'session', sessionId: 'sess-1' })
      sessions.last().finishTurn()
      timers.fireAll()
      expect(sessions.last().closed).toBe(true)

      manager.send(a.id, 'again')
      expect(sessions.all).toHaveLength(2)
      expect(sessions.last().config.resume).toBe('sess-1')
    })

    it('adds only the new part of the running cost total', () => {
      const a = chat('a')
      const session = sessions.last()
      session.finishTurn(0.1)
      manager.send(a.id, 'more')
      session.finishTurn(0.25)
      expect(jobs.get(a.id)?.costUsd).toBeCloseTo(0.25)
    })

    it('marks a failed turn as failed', () => {
      const a = chat('a')
      sessions.last().finishTurn(0, true)
      expect(status(a.id)).toBe('failed')
    })

    it('stores and emits transcript items, and forwards deltas without storing them', () => {
      const a = chat('a')
      sessions.last().emit({ type: 'delta', text: 'Hel' })
      sessions.last().emit({ type: 'item', item: { kind: 'assistant', text: 'Hello' } })
      expect(jobs.transcript(a.id).map((e) => e.item.kind)).toEqual(['user', 'assistant'])
      expect(events).toContainEqual({ type: 'delta', jobId: a.id, text: 'Hel' })
      expect(events).toContainEqual({
        type: 'item',
        jobId: a.id,
        entry: { seq: 2, item: { kind: 'assistant', text: 'Hello' } },
      })
    })

    it('fails the job when its process dies mid-turn, and frees the slot', () => {
      const a = chat('a')
      chat('b')
      const c = chat('c')
      sessions.all[0]!.emit({ type: 'error', message: 'boom' })
      sessions.all[0]!.emit({ type: 'closed' })
      expect(status(a.id)).toBe('failed')
      expect(jobs.transcript(a.id).at(-1)?.item).toEqual({ kind: 'error', message: 'boom' })
      expect(status(c.id)).toBe('running')
    })

    it('ignores events from a session it already closed', () => {
      const a = chat('a')
      const old = sessions.last()
      old.finishTurn()
      timers.fireAll()
      old.emit({ type: 'item', item: { kind: 'assistant', text: 'late' } })
      expect(jobs.transcript(a.id).map((e) => e.item.kind)).toEqual(['user'])
    })
  })

  describe('stop', () => {
    it('interrupts a running job and leaves it idle, not failed', async () => {
      const a = chat('a')
      await manager.stop(a.id)
      expect(sessions.last().interrupted).toBe(1)
      sessions.last().finishTurn(0, true)
      expect(status(a.id)).toBe('idle')
    })

    it('takes a queued job out of the queue', async () => {
      chat('a')
      chat('b')
      const c = chat('c')
      await manager.stop(c.id)
      expect(status(c.id)).toBe('idle')
      sessions.all[0]!.finishTurn()
      expect(sessions.all).toHaveLength(2)
    })

    it('runs a message sent while the turn is being stopped as the next turn', async () => {
      const a = chat('a')
      const session = sessions.last()
      await manager.stop(a.id)
      manager.send(a.id, 'do this instead')
      expect(session.sent).toEqual(['a'])
      session.finishTurn(0, true)
      expect(session.sent).toEqual(['a', 'do this instead'])
      expect(jobs.get(a.id)).toMatchObject({ status: 'running', lastOutcome: null })
      session.finishTurn()
      expect(jobs.get(a.id)?.lastOutcome).toBe('done')
    })

    it('shows a message sent meanwhile as queued when another job was ahead of it', async () => {
      const a = chat('a')
      chat('b')
      const c = chat('c')
      await manager.stop(a.id)
      manager.send(a.id, 'instead')
      sessions.all[0]!.finishTurn(0, true)
      expect(status(c.id)).toBe('running')
      expect(status(a.id)).toBe('queued')
      sessions.all[1]!.finishTurn()
      expect(status(a.id)).toBe('running')
      expect(sessions.all[0]!.sent).toEqual(['a', 'instead'])
    })

    it('closes a session that never answers the interrupt, freeing its slot', async () => {
      const a = chat('a')
      const session = sessions.last()
      await manager.stop(a.id)
      timers.fireAll()
      expect(session.closed).toBe(true)
      expect(jobs.get(a.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
    })

    it('leaves a new turn alone when the interrupt of the last one fails late', async () => {
      const a = chat('a')
      const session = sessions.last()
      let refuse = (_error: Error): void => {}
      session.interrupt = () => new Promise((_resolve, reject) => (refuse = reject))
      const stopped = manager.stop(a.id)
      session.finishTurn(0, true)
      manager.send(a.id, 'next')
      refuse(new Error('late'))
      await stopped
      expect(session.closed).toBe(false)
      expect(status(a.id)).toBe('running')
    })
  })

  describe('halt', () => {
    it('stops the job, starts the next one and waits for the process to go', async () => {
      const a = chat('a')
      chat('b')
      const c = chat('c')
      let exited = (): void => {}
      Object.assign(sessions.all[0]!, { close: () => new Promise<void>((resolve) => (exited = resolve)) })
      let done = false
      const halted = manager.halt(a.id).then(() => (done = true))
      await flush()
      expect(done).toBe(false)
      expect(jobs.get(a.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
      expect(status(c.id)).toBe('running')
      exited()
      await halted
    })

    it("keeps an idle job's outcome", async () => {
      const a = chat('a')
      sessions.last().finishTurn()
      await manager.halt(a.id)
      expect(sessions.last().closed).toBe(true)
      expect(jobs.get(a.id)?.lastOutcome).toBe('done')
    })
  })

  describe('permissions', () => {
    it('shows needs-approval while a request is open', async () => {
      const a = chat('a')
      const handler = sessions.last().config.canUseTool
      const answer = handler('Bash', { command: 'ls' }, { signal: new AbortController().signal, toolUseID: 't1', requestId: 'r1' })
      expect(status(a.id)).toBe('needs-approval')

      broker.respond(broker.pendingRequests()[0]!.id, 'allow')
      await expect(answer).resolves.toMatchObject({ behavior: 'allow' })
      expect(status(a.id)).toBe('running')
    })
  })

  describe("a background subagent's permission request between turns", () => {
    const ask = (session = sessions.last()) =>
      session.config.canUseTool('Bash', {}, { signal: new AbortController().signal, toolUseID: 't', requestId: 'r' })
    const answer = () => broker.respond(broker.pendingRequests()[0]!.id, 'allow')

    it.each([
      [false, 'idle'],
      [true, 'failed'],
    ])('shows needs-approval, then what the last turn left (failed: %s)', async (isError, after) => {
      const job = chat('a')
      sessions.last().finishTurn(0, isError)
      const result = ask()
      expect(status(job.id)).toBe('needs-approval')
      answer()
      await expect(result).resolves.toMatchObject({ behavior: 'allow' })
      expect(status(job.id)).toBe(after)
    })

    it('stays visible when the turn ends, a new one starts or a message waits for a slot', () => {
      const job = chat('a')
      const session = sessions.last()
      void ask()
      session.finishTurn()
      expect(jobs.get(job.id)).toMatchObject({ status: 'needs-approval', lastOutcome: 'done' })
      chat('b')
      chat('c')
      manager.send(job.id, 'next')
      expect(status(job.id)).toBe('needs-approval')
      answer()
      expect(status(job.id)).toBe('queued')
      void ask(session)
      sessions.all[1]!.finishTurn()
      expect(status(job.id)).toBe('needs-approval')
      answer()
      expect(status(job.id)).toBe('running')
    })

    it('is denied by Stop, which ends the subagent', async () => {
      const job = chat('a')
      sessions.last().finishTurn()
      const result = ask()
      await manager.stop(job.id)
      await expect(result).resolves.toMatchObject({ behavior: 'deny' })
      expect(sessions.last().closed).toBe(true)
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'done' })
    })
  })

  describe('activity', () => {
    let now: number
    let timed: JobManager

    beforeEach(() => {
      now = 1000
      timed = new JobManager({
        jobs,
        projects,
        broker,
        createSession: sessions.factory,
        emit: (event) => events.push(event),
        now: () => now,
        timers,
      })
    })

    const start = (prompt = 'a') => timed.create({ projectId, kind: 'chat', prompt })
    const activityEvents = () => events.filter((event) => event.type === 'activity')

    it('starts a turn with its start time and no outcome', () => {
      const job = start()
      expect(jobs.get(job.id)).toMatchObject({ status: 'running', turnStartedAt: 1000, lastOutcome: null })
    })

    it('keeps the turn start when a message arrives mid-turn', () => {
      const job = start()
      now = 2000
      timed.send(job.id, 'and also')
      expect(jobs.get(job.id)?.turnStartedAt).toBe(1000)
    })

    it('emits activity only when it changes', () => {
      const job = start()
      const session = sessions.last()
      session.emit({ type: 'activity', phase: 'writing' })
      now = 1500
      session.emit({ type: 'activity', phase: 'writing' })
      session.emit({ type: 'activity', phase: 'writing' })
      session.emit({ type: 'activity', phase: 'tool', tool: { name: 'Bash', summary: 'npm test' } })
      expect(activityEvents()).toEqual([
        { type: 'activity', jobId: job.id, activity: { phase: 'writing', since: 1000 } },
        {
          type: 'activity',
          jobId: job.id,
          activity: { phase: 'tool', tool: { name: 'Bash', summary: 'npm test' }, since: 1500 },
        },
      ])
    })

    it('records done, failed and stopped', async () => {
      const job = start()
      sessions.last().finishTurn()
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'done' })

      timed.send(job.id, 'again')
      sessions.last().finishTurn(0, true)
      expect(jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })

      timed.send(job.id, 'once more')
      await timed.stop(job.id)
      sessions.last().finishTurn(0, true)
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
    })

    it('starts the clock for a queued follow-up when it is queued, not from the last turn', () => {
      const job = start('first')
      sessions.last().finishTurn()
      start('b')
      start('c')
      start('d')
      now = 9000
      timed.send(job.id, 'follow-up')
      expect(jobs.get(job.id)).toMatchObject({ status: 'queued', turnStartedAt: 9000, lastOutcome: null })
    })

    it('marks a queued job the user stops as stopped', async () => {
      const job = start('first')
      sessions.last().finishTurn()
      start('b')
      start('c')
      start('d')
      timed.send(job.id, 'follow-up')
      await timed.stop(job.id)
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
    })

    it('ends a turn whose session dies as failed and clears activity', () => {
      const job = start()
      sessions.last().emit({ type: 'activity', phase: 'thinking' })
      sessions.last().emit({ type: 'closed' })
      expect(jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
      expect(activityEvents().at(-1)).toEqual({ type: 'activity', jobId: job.id, activity: null })
    })
  })

  describe('chat choices', () => {
    const withChoices = (choices: ChatChoices) =>
      new JobManager({ jobs, projects, broker, createSession: sessions.factory, emit: () => {}, chatChoices: () => choices, timers })

    it('opens sessions on Opus at medium effort in auto mode unless told otherwise', () => {
      const job = chat('a')
      expect(job).toMatchObject({ model: 'opus', effort: 'medium', mode: 'auto' })
      expect(sessions.last().config).toMatchObject({ permissionMode: 'auto', model: 'opus', effort: 'medium' })
    })

    it("leaves Claude Code's own model and effort to a job created with none", () => {
      manager.create({ projectId, kind: 'chat', prompt: 'a', model: null, effort: null })
      expect(sessions.last().config).not.toHaveProperty('model')
      expect(sessions.last().config).not.toHaveProperty('effort')
    })

    it('gives a new job the last choices, then the ones it was created with', () => {
      const custom = withChoices({ model: 'sonnet', effort: 'medium', mode: 'acceptEdits' })
      const defaults = custom.create({ projectId, kind: 'chat', prompt: 'a' })
      expect(defaults).toMatchObject({ model: 'sonnet', effort: 'medium', mode: 'acceptEdits' })
      expect(sessions.last().config).toMatchObject({ model: 'sonnet', effort: 'medium', permissionMode: 'acceptEdits' })
      const explicit = custom.create({ projectId, kind: 'chat', prompt: 'b', model: 'opus', effort: null, mode: 'plan' })
      expect(explicit).toMatchObject({ model: 'opus', effort: null, mode: 'plan' })
      expect(sessions.last().config).toMatchObject({ model: 'opus', permissionMode: 'plan' })
      expect(sessions.last().config).not.toHaveProperty('effort')
      custom.shutdown()
    })

    it('refuses modes and efforts it does not offer', () => {
      expect(() => manager.create({ projectId, kind: 'chat', prompt: 'a', mode: 'bypassPermissions' as ApprovalMode })).toThrow(
        'Unknown approval mode',
      )
      expect(() => manager.create({ projectId, kind: 'chat', prompt: 'a', effort: 'huge' as EffortLevel })).toThrow(
        'Unknown effort',
      )
      expect(jobs.list()).toEqual([])
    })

    it("opens an old job's session with its stored model, even one no longer offered, and the last mode when it has none", () => {
      const custom = withChoices({ model: null, effort: null, mode: 'default' })
      const old = jobs.create({ projectId, title: 'Old', kind: 'chat', skill: null, model: 'claude-retired-1', mode: 'plan' })
      // Migration 8 gives every job a mode; one with none is still read defensively.
      database.db.prepare('UPDATE jobs SET mode = NULL WHERE id = ?').run(old.id)
      custom.send(old.id, 'hello')
      expect(sessions.last().config).toMatchObject({ model: 'claude-retired-1', permissionMode: 'default' })
      custom.shutdown()
    })

    it('applies only the changed choices to an open session, without interrupting its turn', async () => {
      const job = manager.create({ projectId, kind: 'chat', prompt: 'a', model: 'opus', effort: 'high', mode: 'auto' })
      const session = sessions.last()
      const updated = await manager.setChoices(job.id, { model: 'opus', effort: 'low', mode: 'acceptEdits' })
      expect(updated).toMatchObject({ model: 'opus', effort: 'low', mode: 'acceptEdits' })
      expect(jobs.get(job.id)).toMatchObject({ model: 'opus', effort: 'low', mode: 'acceptEdits', status: 'running' })
      expect(events).toContainEqual({ type: 'job', job: updated })
      expect(session.models).toEqual([])
      expect(session.efforts).toEqual(['low'])
      expect(session.modes).toEqual(['acceptEdits'])
      expect(session.interrupted).toBe(0)
      expect(session.closed).toBe(false)
    })

    it("goes back to Claude Code's default model or effort by reopening an idle session, not live", async () => {
      const job = manager.create({ projectId, kind: 'chat', prompt: 'a', model: 'opus', effort: 'high' })
      const session = sessions.last()
      session.finishTurn()
      await manager.setChoices(job.id, { model: null })
      expect(session.models).toEqual([])
      expect(session.closed).toBe(true)
      manager.send(job.id, 'next')
      expect(sessions.last()).not.toBe(session)
      expect(sessions.last().config).not.toHaveProperty('model')
      expect(sessions.last().config).toMatchObject({ effort: 'high' })
    })

    it("goes back to the default effort during a turn by reopening once the turn ends, keeping live changes meanwhile", async () => {
      const job = manager.create({ projectId, kind: 'chat', prompt: 'a', model: 'opus', effort: 'high' })
      const session = sessions.last()
      await manager.setChoices(job.id, { effort: null, mode: 'default' })
      expect(session.efforts).toEqual([])
      expect(session.modes).toEqual(['default'])
      expect(session.closed).toBe(false)
      expect(session.interrupted).toBe(0)
      session.finishTurn()
      expect(session.closed).toBe(true)
      manager.send(job.id, 'next')
      expect(sessions.last()).not.toBe(session)
      expect(sessions.last().config).toMatchObject({ model: 'opus', permissionMode: 'default' })
      expect(sessions.last().config).not.toHaveProperty('effort')
    })

    it('switches to Plan and back, in the job and its session', async () => {
      const job = chat('a')
      const session = sessions.last()
      await manager.setChoices(job.id, { mode: 'plan' })
      expect(jobs.get(job.id)?.mode).toBe('plan')
      await manager.setChoices(job.id, { mode: 'auto' })
      expect(jobs.get(job.id)?.mode).toBe('auto')
      expect(session.modes).toEqual(['plan', 'auto'])
      session.finishTurn()
      session.emit({ type: 'closed' })
      manager.send(job.id, 'next')
      expect(sessions.last()).not.toBe(session)
      expect(sessions.last().config.permissionMode).toBe('auto')
    })

    it('stores a mode Claude Code changes by itself, without setting it back, and reopens with it', () => {
      const job = manager.create({ projectId, kind: 'chat', prompt: 'a', mode: 'plan' })
      const session = sessions.last()
      events.length = 0
      // The user approved the plan: Claude Code leaves plan mode.
      session.emit({ type: 'mode', mode: 'acceptEdits' })
      expect(jobs.get(job.id)?.mode).toBe('acceptEdits')
      expect(events).toContainEqual({ type: 'job', job: jobs.get(job.id) })
      expect(session.modes).toEqual([])
      session.finishTurn()
      session.emit({ type: 'closed' })
      manager.send(job.id, 'next')
      expect(sessions.last()).not.toBe(session)
      expect(sessions.last().config.permissionMode).toBe('acceptEdits')
    })

    it('stores plan mode when Claude enters it, and ignores a report of the mode already stored', () => {
      const job = chat('a')
      const session = sessions.last()
      events.length = 0
      session.emit({ type: 'mode', mode: 'auto' })
      expect(events).toEqual([])
      session.emit({ type: 'mode', mode: 'plan' })
      expect(jobs.get(job.id)?.mode).toBe('plan')
      expect(session.modes).toEqual([])
    })

    it('leaves the stored mode alone when the session reports one Loom does not offer', () => {
      const job = chat('a')
      for (const mode of ['bypassPermissions', 'dontAsk']) sessions.last().emit({ type: 'mode', mode })
      expect(jobs.get(job.id)?.mode).toBe('auto')
    })

    it("ignores the session's old mode while the user's change is on its way", async () => {
      const job = chat('a')
      const session = sessions.last()
      const changing = manager.setChoices(job.id, { mode: 'default' })
      session.emit({ type: 'mode', mode: 'auto' })
      await changing
      expect(jobs.get(job.id)?.mode).toBe('default')
      session.emit({ type: 'mode', mode: 'plan' })
      expect(jobs.get(job.id)?.mode).toBe('plan')
    })

    it('ignores modes reported by a session that refused the stored one and will be reopened', async () => {
      const job = chat('a')
      const session = sessions.last()
      session.choiceError = new Error('refused')
      await manager.setChoices(job.id, { mode: 'default' })
      session.emit({ type: 'mode', mode: 'auto' })
      expect(jobs.get(job.id)?.mode).toBe('default')
    })

    it('stores the choices of a job without an open session for its next one', async () => {
      const job = chat('a')
      sessions.last().finishTurn()
      timers.fireAll()
      await manager.setChoices(job.id, { model: 'haiku', effort: 'max' })
      manager.send(job.id, 'next')
      expect(sessions.last().config).toMatchObject({ model: 'haiku', effort: 'max' })
    })

    it('closes an idle session that refuses a change, but keeps a running one', async () => {
      const idleJob = chat('idle')
      const busyJob = chat('busy')
      const [idle, busy] = sessions.all
      idle!.finishTurn()
      idle!.choiceError = new Error('refused')
      busy!.choiceError = new Error('refused')
      await manager.setChoices(idleJob.id, { mode: 'default' })
      await manager.setChoices(busyJob.id, { mode: 'default' })
      expect(idle!.closed).toBe(true)
      expect(busy!.closed).toBe(false)
      expect(jobs.get(idleJob.id)?.mode).toBe('default')
      expect(jobs.get(busyJob.id)?.mode).toBe('default')
    })

    it('reopens a session that refused a change during a turn once the turn ends, with the stored choices', async () => {
      const job = chat('busy')
      const session = sessions.last()
      session.choiceError = new Error('refused')
      await manager.setChoices(job.id, { mode: 'default' })
      expect(session.closed).toBe(false)
      expect(session.interrupted).toBe(0)
      session.finishTurn()
      expect(session.closed).toBe(true)
      manager.send(job.id, 'next')
      expect(sessions.last()).not.toBe(session)
      expect(sessions.last().config.permissionMode).toBe('default')
    })

    it('still applies the other changes when one is refused', async () => {
      const job = chat('busy')
      const session = sessions.last()
      session.modelError = new Error('unknown model')
      await manager.setChoices(job.id, { model: 'opus', effort: 'low', mode: 'plan' })
      expect(session.efforts).toEqual(['low'])
      expect(session.modes).toEqual(['plan'])
    })

    it('refuses unknown choices and unknown jobs', async () => {
      const job = chat('a')
      await expect(manager.setChoices(job.id, { mode: 'dontAsk' as ApprovalMode })).rejects.toThrow('Unknown approval mode')
      await expect(manager.setChoices(job.id, { effort: 'huge' as EffortLevel })).rejects.toThrow('Unknown effort')
      await expect(manager.setChoices('nope', { mode: 'plan' })).rejects.toThrow('Job not found')
      expect(jobs.get(job.id)?.mode).toBe('auto')
    })
  })

  describe('suggestions', () => {
    const suggestionEvents = () => events.filter((event) => event.type === 'suggestion')

    it('emits the suggestion a session reports, without storing it', () => {
      const job = chat('a')
      sessions.last().finishTurn()
      sessions.last().emit({ type: 'suggestion', text: 'run the tests' })
      expect(suggestionEvents()).toEqual([{ type: 'suggestion', jobId: job.id, text: 'run the tests' }])
      expect(JSON.stringify(jobs.get(job.id))).not.toContain('run the tests')
    })

    it('clears it when the user sends a message', () => {
      const job = chat('a')
      sessions.last().finishTurn()
      sessions.last().emit({ type: 'suggestion', text: 'run the tests' })
      manager.send(job.id, 'something else')
      expect(suggestionEvents().at(-1)).toEqual({ type: 'suggestion', jobId: job.id, text: null })
    })

    it('clears one that arrived while the job waited in the queue when its turn starts', () => {
      const job = chat('a')
      sessions.all[0]!.finishTurn()
      chat('b')
      chat('c')
      manager.send(job.id, 'queued')
      sessions.all[0]!.emit({ type: 'suggestion', text: 'late' })
      expect(suggestionEvents()).toEqual([{ type: 'suggestion', jobId: job.id, text: 'late' }])
      sessions.all[1]!.finishTurn()
      expect(status(job.id)).toBe('running')
      expect(suggestionEvents().at(-1)).toEqual({ type: 'suggestion', jobId: job.id, text: null })
    })

    it('ignores a suggestion that arrives during a turn', () => {
      const job = chat('a')
      sessions.last().finishTurn()
      sessions.last().emit({ type: 'suggestion', text: 'old' })
      manager.send(job.id, 'new message')
      sessions.last().emit({ type: 'suggestion', text: 'old' })
      expect(suggestionEvents()).toEqual([
        { type: 'suggestion', jobId: job.id, text: 'old' },
        { type: 'suggestion', jobId: job.id, text: null },
      ])
    })

    it('emits nothing to clear when there was no suggestion', () => {
      const job = chat('a')
      sessions.last().finishTurn()
      manager.send(job.id, 'again')
      expect(suggestionEvents()).toEqual([])
    })

    it('clears it when the job is removed or its session closes', () => {
      const a = chat('a')
      sessions.last().finishTurn()
      sessions.last().emit({ type: 'suggestion', text: 'x' })
      sessions.last().emit({ type: 'closed' })
      expect(suggestionEvents().at(-1)).toEqual({ type: 'suggestion', jobId: a.id, text: null })

      const b = chat('b')
      sessions.last().finishTurn()
      sessions.last().emit({ type: 'suggestion', text: 'y' })
      manager.remove(b.id)
      expect(suggestionEvents().at(-1)).toEqual({ type: 'suggestion', jobId: b.id, text: null })
    })
  })

  describe('remove', () => {
    it('closes the session, deletes the job and starts the next queued one', () => {
      const a = chat('a')
      chat('b')
      const c = chat('c')
      const session = sessions.all[0]!
      manager.remove(a.id)
      expect(session.closed).toBe(true)
      expect(jobs.get(a.id)).toBeNull()
      expect(events).toContainEqual({ type: 'job-removed', jobId: a.id })
      expect(status(c.id)).toBe('running')
    })

    it('removes a project with all its jobs', () => {
      const a = chat('a')
      manager.removeProject(projectId)
      expect(jobs.get(a.id)).toBeNull()
      expect(projects.get(projectId)).toBeNull()
    })
  })

  it('closes every session on shutdown', () => {
    chat('a')
    chat('b')
    manager.shutdown()
    expect(sessions.all.every((session) => session.closed)).toBe(true)
  })

  describe('session context', () => {
    let remoteId: string
    let contexts: { job: string; resolve: (context: SessionContext) => void; reject: (error: Error) => void }[]
    let released: number
    let remote: JobManager

    beforeEach(() => {
      remoteId = projects.add('/home/alice/app', hostId).id
      contexts = []
      released = 0
      remote = new JobManager({
        jobs,
        projects,
        broker,
        createSession: sessions.factory,
        emit: (event) => events.push(event),
        timers,
        sessionContext: (job, project) =>
          project.hostId === null
            ? { cwd: project.path }
            : new Promise<SessionContext>((resolve, reject) => contexts.push({ job: job.id, resolve, reject })),
      })
    })

    const remoteChat = (prompt: string) => remote.create({ projectId: remoteId, kind: 'chat', prompt })
    const spawn = vi.fn()
    const ready = (index = 0) => {
      contexts[index]!.resolve({ cwd: '/home/alice/app', spawn, release: () => released++ })
      return flush()
    }

    it('opens a local session at once, without waiting', () => {
      remote.create({ projectId, kind: 'chat', prompt: 'local' })
      expect(sessions.last().config.cwd).toBe('/work/app')
      expect(sessions.last().config.spawn).toBeUndefined()
    })

    it('waits for the context, queueing messages, then opens the session with its cwd and spawner', async () => {
      const job = remoteChat('first')
      remote.send(job.id, 'second')
      expect(sessions.all).toHaveLength(0)
      expect(status(job.id)).toBe('running')
      await ready()
      expect(sessions.last().config).toMatchObject({ cwd: '/home/alice/app', spawn, resume: null })
      expect(sessions.last().sent).toEqual(['first', 'second'])
    })

    it('fails the job with the message when the context cannot be made', async () => {
      const job = remoteChat('go')
      contexts[0]!.reject(new Error("Claude Code isn't installed in alice/dev."))
      await flush()
      expect(sessions.all).toHaveLength(0)
      expect(jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
      expect(jobs.transcript(job.id).at(-1)?.item).toEqual({
        kind: 'error',
        message: "Claude Code isn't installed in alice/dev.",
      })
    })

    it('releases the context when its session closes', async () => {
      remoteChat('go')
      await ready()
      sessions.last().finishTurn()
      expect(released).toBe(0)
      timers.fireAll()
      expect(released).toBe(1)
    })

    it('stops a job whose session is still opening, and releases the context when it arrives', async () => {
      const job = remoteChat('go')
      await remote.stop(job.id)
      expect(jobs.get(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
      await ready()
      expect(sessions.all).toHaveLength(0)
      expect(released).toBe(1)
    })

    it('fails open sessions on a lost connection, then resumes the conversation on the next message', async () => {
      const job = remoteChat('go')
      remote.create({ projectId, kind: 'chat', prompt: 'local' })
      const local = sessions.last()
      await ready()
      const first = sessions.last()
      first.emit({ type: 'session', sessionId: 'sess-7' })
      remote.connectionLost(hostId, 'alice/dev')
      expect(first.closed).toBe(true)
      expect(local.closed).toBe(false)
      expect(released).toBe(1)
      expect(jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
      expect(jobs.transcript(job.id).at(-1)?.item).toEqual({ kind: 'error', message: 'Lost the connection to alice/dev' })

      remote.send(job.id, 'try again')
      await ready(1)
      expect(sessions.last()).not.toBe(first)
      expect(sessions.last().config.resume).toBe('sess-7')
      expect(sessions.last().sent).toEqual(['try again'])
    })
  })

  describe('subagents', () => {
    const agentEvents = () => events.filter((event) => event.type === 'agents')
    const call = (id: string, input: object = { description: 'Find callers' }) =>
      sessions.last().emit({ type: 'item', item: { kind: 'tool-use', id, name: 'Agent', input } })

    it('counts an Agent call as running until its result comes back', () => {
      const job = chat('a')
      call('t1')
      call('t2')
      sessions.last().emit({ type: 'item', item: { kind: 'tool-result', toolUseId: 't1', text: 'done', isError: false } })
      expect(agentEvents()).toEqual([
        { type: 'agents', jobId: job.id, running: ['t1'] },
        { type: 'agents', jobId: job.id, running: ['t1', 't2'] },
        { type: 'agents', jobId: job.id, running: ['t2'] },
      ])
    })

    it('keeps a background subagent past its call and its turn, until its end notice', () => {
      const job = chat('a')
      call('t1')
      sessions.last().emit({ type: 'agent-start', toolUseId: 't1', background: true })
      sessions.last().emit({ type: 'item', item: { kind: 'tool-result', toolUseId: 't1', text: 'launched', isError: false } })
      sessions.last().finishTurn()
      expect(agentEvents().at(-1)).toEqual({ type: 'agents', jobId: job.id, running: ['t1'] })
      sessions.last().emit({
        type: 'item',
        item: { kind: 'agent-end', parentId: 't1', status: 'completed', toolUses: 4, durationMs: 900 },
      })
      expect(agentEvents().at(-1)).toEqual({ type: 'agents', jobId: job.id, running: [] })
    })

    it('treats run_in_background calls as background from the start', () => {
      chat('a')
      call('t1', { description: 'x', run_in_background: true })
      sessions.last().emit({ type: 'item', item: { kind: 'tool-result', toolUseId: 't1', text: 'launched', isError: false } })
      expect(agentEvents().at(-1)?.running).toEqual(['t1'])
    })

    it('drops foreground subagents at turn end and all of them when the session closes', () => {
      chat('a')
      call('t1')
      call('t2', { description: 'x', run_in_background: true })
      sessions.last().finishTurn()
      expect(agentEvents().at(-1)?.running).toEqual(['t2'])
      sessions.last().emit({ type: 'closed' })
      expect(agentEvents().at(-1)?.running).toEqual([])
    })

    it('stores subagent steps and end notices in the transcript', () => {
      const job = chat('a')
      sessions.last().emit({ type: 'item', item: { kind: 'agent-step', parentId: 't1', name: 'Read', summary: 'a.ts' } })
      expect(jobs.transcript(job.id).at(-1)?.item).toEqual({ kind: 'agent-step', parentId: 't1', name: 'Read', summary: 'a.ts' })
    })

    it('drops background subagents with a session reopened for new choices, so the next one can close when idle', async () => {
      const job = chat('a')
      call('t1', { description: 'x', run_in_background: true })
      const answer = sessions.last().config.canUseTool('Bash', {}, { signal: new AbortController().signal, toolUseID: 't', requestId: 'r' })
      await manager.setChoices(job.id, { model: null })
      sessions.last().finishTurn()
      expect(sessions.last().closed).toBe(true)
      expect(agentEvents().at(-1)?.running).toEqual([])
      await expect(answer).resolves.toMatchObject({ behavior: 'deny' })
      expect(broker.pendingRequests()).toEqual([])
      manager.send(job.id, 'next')
      sessions.last().finishTurn()
      timers.fireAll()
      expect(sessions.last().closed).toBe(true)
    })

    it("doesn't close an idle session while a background subagent runs", () => {
      chat('a')
      call('t1', { description: 'x', run_in_background: true })
      sessions.last().finishTurn()
      timers.fireAll()
      expect(sessions.last().closed).toBe(false)
      sessions.last().emit({
        type: 'item',
        item: { kind: 'agent-end', parentId: 't1', status: 'completed', toolUses: null, durationMs: null },
      })
      timers.fireAll()
      expect(sessions.last().closed).toBe(true)
    })
  })
})
