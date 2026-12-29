import { beforeEach, describe, expect, it } from 'vitest'
import type { PermissionRequest } from '@shared/models'
import { PermissionBroker } from '../../../src/main/agent/PermissionBroker'

describe('PermissionBroker', () => {
  let requested: PermissionRequest[]
  let resolved: PermissionRequest[]
  let broker: PermissionBroker
  let ids: number

  beforeEach(() => {
    requested = []
    resolved = []
    ids = 0
    broker = new PermissionBroker(
      { requested: (r) => requested.push(r), resolved: (r) => resolved.push(r) },
      () => `req-${++ids}`,
    )
  })

  const ask = (jobId: string, toolName = 'Bash', signal = new AbortController().signal) =>
    broker.handlerFor(jobId)(toolName, { command: 'ls' }, { signal, toolUseID: 'tu', requestId: 'r', title: 'Run ls?' })

  it('turns a tool call into a pending request and allows it when the user does', async () => {
    const answer = ask('job-1')
    expect(requested).toEqual([
      { id: 'req-1', jobId: 'job-1', toolName: 'Bash', input: { command: 'ls' }, title: 'Run ls?', description: undefined, toolUseId: 'tu' },
    ])
    expect(broker.hasPending('job-1')).toBe(true)

    broker.respond('req-1', 'allow')
    await expect(answer).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } })
    expect(broker.hasPending('job-1')).toBe(false)
    expect(resolved.map((r) => r.id)).toEqual(['req-1'])
  })

  it('denies with a message', async () => {
    const answer = ask('job-1')
    broker.respond('req-1', 'deny')
    await expect(answer).resolves.toMatchObject({ behavior: 'deny' })
  })

  it('remembers "allow for this job" per tool and per job', async () => {
    const first = ask('job-1')
    broker.respond('req-1', 'allow-session')
    await first

    await expect(ask('job-1')).resolves.toMatchObject({ behavior: 'allow' })
    expect(requested).toHaveLength(1)

    void ask('job-1', 'Write')
    void ask('job-2')
    expect(requested).toHaveLength(3)
  })

  it('denies when the SDK cancels the call', async () => {
    const controller = new AbortController()
    const answer = ask('job-1', 'Bash', controller.signal)
    controller.abort()
    await expect(answer).resolves.toMatchObject({ behavior: 'deny' })
    expect(broker.pendingRequests()).toEqual([])
  })

  it('denies at once when the SDK had already cancelled the call', async () => {
    await expect(ask('job-1', 'Bash', AbortSignal.abort())).resolves.toMatchObject({ behavior: 'deny' })
    expect(requested).toEqual([])
    expect(broker.pendingRequests()).toEqual([])
  })

  it('denyPending keeps the session allows', async () => {
    const allowed = ask('job-1')
    broker.respond('req-1', 'allow-session')
    await allowed
    const open = ask('job-1', 'Write')
    broker.denyPending('job-1')
    await expect(open).resolves.toMatchObject({ behavior: 'deny' })
    await expect(ask('job-1')).resolves.toMatchObject({ behavior: 'allow' })
  })

  it('forgetJob denies open requests and drops session allows', async () => {
    const allowed = ask('job-1')
    broker.respond('req-1', 'allow-session')
    await allowed
    const open = ask('job-1', 'Write')
    broker.forgetJob('job-1')
    await expect(open).resolves.toMatchObject({ behavior: 'deny' })

    void ask('job-1')
    expect(requested.at(-1)?.toolName).toBe('Bash')
  })

  it('ignores answers to unknown requests', () => {
    expect(() => broker.respond('nope', 'allow')).not.toThrow()
  })

  it("asks for Loom's own tools directly and answers true or false", async () => {
    const yes = broker.ask('job-1', 'Start job', { repo: 'app' }, 'Start a job in app')
    expect(requested[0]).toMatchObject({ jobId: 'job-1', toolName: 'Start job', title: 'Start a job in app' })
    broker.respond('req-1', 'allow')
    await expect(yes).resolves.toBe(true)
    const no = broker.ask('job-1', 'Start job', { repo: 'app' }, 'Start a job in app')
    broker.respond('req-2', 'deny')
    await expect(no).resolves.toBe(false)
  })

  it('lets "for this job" cover later asks of the same tool', async () => {
    const first = broker.ask('job-1', 'Start job', {}, 'Start')
    broker.respond('req-1', 'allow-session')
    await first
    await expect(broker.ask('job-1', 'Start job', {}, 'Start')).resolves.toBe(true)
    expect(requested).toHaveLength(1)
  })
})
