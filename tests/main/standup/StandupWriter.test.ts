import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { StandupActivity } from '@shared/models'
import { describe, expect, it } from 'vitest'
import { StandupWriter, standupPrompt, type StandupInput } from '../../../src/main/standup/StandupWriter'
import { fakeQuery } from '../../fixtures'

const activity: StandupActivity = {
  since: new Date('2026-12-11T00:00').getTime(),
  sessions: [
    {
      hostId: 'h1',
      hostLabel: 'dev-box',
      sessionId: 's1',
      folder: '/work/app',
      branch: 'abc-1-retry',
      title: 'Fix retry header',
      prompts: ['fix the retry header'],
      lastReply: 'Opened #12.',
      lastActiveAt: new Date('2026-12-11T10:00').getTime(),
    },
  ],
  pullRequests: [{ repo: 'acme/app', number: 12, title: 'Send retry header', url: 'https://x/12', event: 'merged' }],
  githubNote: null,
  skipped: [],
}

const input: StandupInput = {
  activity,
  inProgress: ['ABC-2: Add the cache'],
  style: 'STYLE EXAMPLE',
  now: new Date('2026-12-14T09:00'),
}

const result = (fields: Record<string, unknown>) => ({ type: 'result', ...fields }) as unknown as SDKMessage

describe('standupPrompt', () => {
  it('puts sessions, PRs, cards and the style in the prompt', () => {
    const prompt = standupPrompt(input)
    for (const part of [
      'STYLE EXAMPLE',
      'Fix retry header',
      'abc-1-retry',
      'dev-box',
      'fix the retry header',
      'Opened #12.',
      'acme/app#12',
      'Send retry header',
      'merged',
      'ABC-2: Add the cache',
      'Since Fri',
    ]) {
      expect(prompt).toContain(part)
    }
  })
})

describe('StandupWriter', () => {
  it('calls Claude with no tools and no saved session', async () => {
    const { queryFn, calls } = fakeQuery({ messages: [result({ subtype: 'success', result: 'ok' })] })
    await new StandupWriter(queryFn, '/bin/claude').write(input)
    expect(calls[0]!.options).toMatchObject({
      model: 'haiku',
      tools: [],
      maxTurns: 1,
      persistSession: false,
      settingSources: [],
      pathToClaudeCodeExecutable: '/bin/claude',
    })
    expect(calls[0]!.prompt).toBe(standupPrompt(input))
  })

  it('returns the result text', async () => {
    const { queryFn } = fakeQuery({ messages: [result({ subtype: 'success', result: '  *Yesterday*\n• x  ' })] })
    await expect(new StandupWriter(queryFn).write(input)).resolves.toEqual({ ok: true, text: '*Yesterday*\n• x' })
  })

  it('reports a failed call', async () => {
    const { queryFn } = fakeQuery({ messages: [result({ subtype: 'error_during_execution', errors: ['boom'] })] })
    const draft = await new StandupWriter(queryFn).write(input)
    expect(draft.ok).toBe(false)
  })

  it('does not call Claude with nothing to report', async () => {
    const { queryFn, calls } = fakeQuery()
    const empty = { ...input, activity: { ...activity, sessions: [], pullRequests: [] } }
    await expect(new StandupWriter(queryFn).write(empty)).resolves.toEqual({
      ok: false,
      message: 'Nothing to report for this window.',
    })
    expect(calls).toHaveLength(0)
  })
})
