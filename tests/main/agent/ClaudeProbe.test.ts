import { describe, expect, it, vi } from 'vitest'
import { ClaudeProbe, describeAccount } from '../../../src/main/agent/ClaudeProbe'
import { fakeQuery } from '../../fixtures'

describe('describeAccount', () => {
  it('shows the logged-in email and plan', () => {
    expect(describeAccount({ email: 'me@example.com', subscriptionType: 'max' }, {})).toEqual({
      status: 'ok',
      label: 'me@example.com · max',
      apiKeyOverride: false,
      subscription: true,
    })
  })

  it('treats a plan login as billed when ANTHROPIC_API_KEY overrides it', () => {
    const state = describeAccount({ email: 'me@example.com', subscriptionType: 'max' }, { ANTHROPIC_API_KEY: 'x' })
    expect(state).toMatchObject({ apiKeyOverride: true, subscription: false })
  })

  it('treats a login without a plan as billed', () => {
    expect(describeAccount({ email: 'me@example.com' }, {})).toMatchObject({ subscription: false })
  })

  it('names a cloud provider', () => {
    expect(describeAccount({ apiProvider: 'bedrock' }, {})).toMatchObject({
      status: 'ok',
      label: 'Amazon Bedrock',
      subscription: false,
    })
  })

  it('accepts an API key from any source and flags ANTHROPIC_API_KEY', () => {
    expect(describeAccount({ apiKeySource: 'ANTHROPIC_API_KEY' }, { ANTHROPIC_API_KEY: 'x' })).toEqual({
      status: 'ok',
      label: 'API key (ANTHROPIC_API_KEY)',
      apiKeyOverride: true,
      subscription: false,
    })
  })

  it('reports not logged in when there is no credential', () => {
    expect(describeAccount({}, {})).toEqual({ status: 'not-logged-in' })
    expect(describeAccount({ apiKeySource: 'none' }, {})).toEqual({ status: 'not-logged-in' })
  })
})

describe('ClaudeProbe', () => {
  it('lists non-builtin commands for a folder, sorted, and closes the process', async () => {
    const { queryFn, calls } = fakeQuery({
      commands: [
        { name: 'trip:plan', description: 'Plan a trip', argumentHint: '<place>' },
        { name: 'clear', description: 'Clear', argumentHint: '', builtin: true },
        { name: 'deploy', description: 'Deploy', argumentHint: '' },
      ],
    })
    const probe = new ClaudeProbe(queryFn)
    const skills = await probe.skills('/work/app')
    expect(skills.map((s) => s.name)).toEqual(['deploy', 'trip:plan'])
    expect(calls[0]?.options?.cwd).toBe('/work/app')
    expect(calls[0]?.closed).toBe(true)
  })

  it('caches per folder, but a fresh auth check probes again', async () => {
    const { queryFn, calls } = fakeQuery({ account: { email: 'me@example.com' } })
    const probe = new ClaudeProbe(queryFn)
    await probe.skills('/a')
    await probe.skills('/a')
    expect(calls).toHaveLength(1)
    await expect(probe.auth('/a', {})).resolves.toMatchObject({ status: 'ok' })
    expect(calls).toHaveLength(2)
  })

  it('gives up on a Claude Code that never answers, ends it, and tries again next time', async () => {
    const { queryFn, calls } = fakeQuery({ commands: [{ name: 'deploy', description: 'Deploy', argumentHint: '' }] })
    let hang = true
    const probe = new ClaudeProbe(
      ((params) => Object.assign(queryFn(params), hang ? { accountInfo: () => new Promise(() => {}) } : {})) as typeof queryFn,
      undefined,
      20,
    )
    await expect(probe.skills('/a')).rejects.toThrow("didn't answer")
    expect(calls[0]?.closed).toBe(true)
    hang = false
    await expect(probe.skills('/a')).resolves.toHaveLength(1)
  })

  it('turns a failed start into an error state', async () => {
    const probe = new ClaudeProbe(() => {
      throw new Error('spawn ENOENT')
    })
    await expect(probe.auth('/a', {})).resolves.toEqual({ status: 'error', message: 'spawn ENOENT' })
  })

  it('probes a workspace folder through its spawner, cached apart from the same path on this computer', async () => {
    const { queryFn, calls } = fakeQuery({ commands: [{ name: 'deploy', description: 'Deploy', argumentHint: '' }] })
    const probe = new ClaudeProbe(queryFn, '/app/claude')
    const spawn = vi.fn()
    await probe.skills('/home/alice/app')
    await probe.skills('/home/alice/app', { hostId: 'h1', spawn })
    await probe.skills('/home/alice/app', { hostId: 'h1', spawn })
    expect(calls).toHaveLength(2)
    expect(calls[0]?.options?.pathToClaudeCodeExecutable).toBe('/app/claude')
    expect(calls[1]?.options?.spawnClaudeCodeProcess).toBe(spawn)
    expect(calls[1]?.options).not.toHaveProperty('pathToClaudeCodeExecutable')
    expect(calls[1]?.options?.cwd).toBe('/home/alice/app')
  })

  it('lists the models a folder offers with their effort levels, from the same cached probe as skills', async () => {
    const { queryFn, calls } = fakeQuery({
      models: [
        { value: 'opus', displayName: 'Opus', description: 'Most capable', supportedEffortLevels: ['low', 'high', 'max'] },
        { value: 'haiku', displayName: 'Haiku', description: 'Fastest' },
      ],
    })
    const probe = new ClaudeProbe(queryFn)
    await probe.skills('/a')
    await expect(probe.models('/a')).resolves.toEqual([
      { value: 'opus', displayName: 'Opus', description: 'Most capable', efforts: ['low', 'high', 'max'] },
      { value: 'haiku', displayName: 'Haiku', description: 'Fastest', efforts: [] },
    ])
    expect(calls).toHaveLength(1)
  })

  it('keeps skills and the login check working when Claude Code cannot list models', async () => {
    const { queryFn } = fakeQuery({
      account: { email: 'me@example.com' },
      commands: [{ name: 'deploy', description: 'Deploy', argumentHint: '' }],
      modelsError: new Error('Unknown request: supported_models'),
    })
    const probe = new ClaudeProbe(queryFn)
    await expect(probe.skills('/a')).resolves.toMatchObject([{ name: 'deploy' }])
    await expect(probe.auth('/a', {})).resolves.toMatchObject({ status: 'ok', label: 'me@example.com' })
    await expect(probe.models('/a')).resolves.toEqual([])
  })

  it('lists the models of a workspace through its spawner', async () => {
    const { queryFn, calls } = fakeQuery({ models: [{ value: 'opus', displayName: 'Opus', description: '' }] })
    const spawn = vi.fn()
    const models = await new ClaudeProbe(queryFn).models('/home/alice/app', { on: { hostId: 'h1', spawn } })
    expect(models.map((model) => model.value)).toEqual(['opus'])
    expect(calls[0]?.options?.spawnClaudeCodeProcess).toBe(spawn)
  })

  it('checks the login inside a workspace through its spawner', async () => {
    const { queryFn, calls } = fakeQuery({ account: { email: 'me@example.com', subscriptionType: 'max' } })
    const spawn = vi.fn()
    const state = await new ClaudeProbe(queryFn).auth('/home/alice', {}, { hostId: 'h1', spawn })
    expect(state).toMatchObject({ status: 'ok', label: 'me@example.com · max' })
    expect(calls[0]?.options?.spawnClaudeCodeProcess).toBe(spawn)
  })
})
