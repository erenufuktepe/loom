import { describe, expect, it, vi } from 'vitest'
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { AgentSession, MCP_WAIT_MS, type SessionEvent } from '../../../src/main/agent/AgentSession'
import { fakeQuery } from '../../fixtures'

const allow = () => Promise.resolve({ behavior: 'allow' as const })
const config = { cwd: '/work/app', resume: 'sess-9', canUseTool: allow, permissionMode: 'auto' as const }

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('AgentSession', () => {
  it('starts Claude Code with the project folder, resume id and full settings', () => {
    const { queryFn, calls } = fakeQuery()
    new AgentSession(config, () => {}, queryFn)
    expect(calls[0]?.options).toMatchObject({
      cwd: '/work/app',
      resume: 'sess-9',
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      includePartialMessages: true,
      canUseTool: allow,
      permissionMode: 'auto',
      promptSuggestions: true,
    })
  })

  it("adds a general chat's tool server, allowed tools and note to the preset prompt", () => {
    const { queryFn, calls } = fakeQuery()
    const extras = { mcpServers: {}, allowedTools: ['mcp__loom__list_repos'], appendSystemPrompt: 'You are above the repos.' }
    new AgentSession({ ...config, extras }, () => {}, queryFn)
    expect(calls[0]?.options).toMatchObject({
      systemPrompt: { type: 'preset', preset: 'claude_code', append: 'You are above the repos.' },
      mcpServers: {},
      allowedTools: ['mcp__loom__list_repos'],
    })
  })

  it('leaves tool servers and allowed tools out of an ordinary job', () => {
    const { queryFn, calls } = fakeQuery()
    new AgentSession(config, () => {}, queryFn)
    expect(calls[0]?.options?.mcpServers).toBeUndefined()
    expect(calls[0]?.options?.allowedTools).toBeUndefined()
  })

  it('starts the bundled CLI at the given path when there is no spawner', () => {
    const { queryFn, calls } = fakeQuery()
    new AgentSession({ ...config, claudeExecutable: '/app/claude' }, () => {}, queryFn)
    expect(calls[0]?.options?.pathToClaudeCodeExecutable).toBe('/app/claude')
    expect(calls[0]?.options?.spawnClaudeCodeProcess).toBeUndefined()
  })

  it('starts Claude Code through the spawner, never the local CLI path, when one is given', () => {
    const { queryFn, calls } = fakeQuery()
    const spawn = vi.fn()
    new AgentSession({ ...config, claudeExecutable: '/app/claude', spawn }, () => {}, queryFn)
    expect(calls[0]?.options?.spawnClaudeCodeProcess).toBe(spawn)
    expect(calls[0]?.options).not.toHaveProperty('pathToClaudeCodeExecutable')
  })

  it("passes the chosen model and effort, and none when Claude Code's defaults apply", () => {
    const { queryFn, calls } = fakeQuery()
    new AgentSession({ ...config, model: 'claude-old-1', effort: 'xhigh', permissionMode: 'plan' }, () => {}, queryFn)
    expect(calls[0]?.options).toMatchObject({ model: 'claude-old-1', effort: 'xhigh', permissionMode: 'plan' })
    new AgentSession(config, () => {}, queryFn)
    expect(calls[1]?.options).not.toHaveProperty('model')
    expect(calls[1]?.options).not.toHaveProperty('effort')
  })

  it('changes the model and effort of the running process', async () => {
    const { queryFn, calls } = fakeQuery()
    const session = new AgentSession(config, () => {}, queryFn)
    await session.setModel('opus')
    await session.setModel(null)
    await session.setEffort('max')
    await session.setEffort(null)
    expect(calls[0]?.models).toEqual(['opus', undefined])
    expect(calls[0]?.flagSettings).toEqual([{ effortLevel: 'max' }, { effortLevel: null }])
  })

  it('switches the running process to another permission mode', async () => {
    const { queryFn, calls } = fakeQuery()
    const session = new AgentSession(config, () => {}, queryFn)
    await session.setPermissionMode('acceptEdits')
    expect(calls[0]?.modes).toEqual(['acceptEdits'])
  })

  it('feeds each send() to the query as a user message', async () => {
    const { queryFn, calls } = fakeQuery()
    const session = new AgentSession(config, () => {}, queryFn)
    session.send('hello')
    session.send('again')
    await settle()
    void session.close()
    const received: SDKUserMessage[] = []
    for await (const message of calls[0]!.prompt as AsyncIterable<SDKUserMessage>) received.push(message)
    expect(received).toEqual([
      { type: 'user', message: { role: 'user', content: 'hello' }, parent_tool_use_id: null },
      { type: 'user', message: { role: 'user', content: 'again' }, parent_tool_use_id: null },
    ])
  })

  it('holds the first message until no MCP server is still connecting', async () => {
    vi.useFakeTimers()
    try {
      const pending = [{ name: 'plugin:x:slack', status: 'pending' }] as never
      const connected = [{ name: 'plugin:x:slack', status: 'connected' }] as never
      const { queryFn, calls } = fakeQuery({ mcpStatus: [pending, pending, connected] })
      const session = new AgentSession(config, () => {}, queryFn)
      session.send('post it')
      const received: SDKUserMessage[] = []
      const reading = (async () => {
        for await (const message of calls[0]!.prompt as AsyncIterable<SDKUserMessage>) received.push(message)
      })()
      await vi.advanceTimersByTimeAsync(300)
      expect(received).toEqual([])
      await vi.advanceTimersByTimeAsync(300)
      expect(received.map((m) => m.message.content)).toEqual(['post it'])
      expect(calls[0]!.mcpChecks).toBe(3)
      void session.close()
      await reading
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends a turn stopped before its message was sent, and never sends that message', async () => {
    vi.useFakeTimers()
    try {
      const pending = [{ name: 'slow', status: 'pending' }] as never
      const { queryFn, calls } = fakeQuery({ mcpStatus: [pending, pending, []] })
      const events: SessionEvent[] = []
      const session = new AgentSession(config, (event) => event.type !== 'closed' && events.push(event), queryFn)
      session.send('delete everything')
      await session.interrupt()
      expect(events).toEqual([{ type: 'turn-end', totalCostUsd: 0, isError: true }])
      session.send('hello')
      await vi.advanceTimersByTimeAsync(1000)
      await session.close()
      const received: SDKUserMessage[] = []
      for await (const message of calls[0]!.prompt as AsyncIterable<SDKUserMessage>) received.push(message)
      expect(received.map((message) => message.message.content)).toEqual(['hello'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops queued follow-ups with the turn it interrupts', async () => {
    const { queryFn } = fakeQuery()
    const interrupt = vi.fn(() => Promise.resolve(undefined))
    const session = new AgentSession(config, () => {}, ((params) => Object.assign(queryFn(params), { interrupt })) as typeof queryFn)
    session.send('hello')
    await settle()
    await session.interrupt()
    expect(interrupt).toHaveBeenCalledWith({ cancelQueued: true })
  })

  it('sends anyway when MCP servers are still connecting after the wait', async () => {
    vi.useFakeTimers()
    try {
      const { queryFn, calls } = fakeQuery({ mcpStatus: [[{ name: 'slow', status: 'pending' }] as never] })
      const session = new AgentSession(config, () => {}, queryFn)
      session.send('hi')
      const received: SDKUserMessage[] = []
      const reading = (async () => {
        for await (const message of calls[0]!.prompt as AsyncIterable<SDKUserMessage>) received.push(message)
      })()
      await vi.advanceTimersByTimeAsync(MCP_WAIT_MS - 500)
      expect(received).toEqual([])
      await vi.advanceTimersByTimeAsync(1000)
      expect(received).toHaveLength(1)
      void session.close()
      await reading
    } finally {
      vi.useRealTimers()
    }
  })

  it('emits normalized messages, then closed', async () => {
    const messages = [
      { type: 'system', subtype: 'init', session_id: 's-1' },
      { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.5, duration_ms: 1 },
    ] as SDKMessage[]
    const { queryFn } = fakeQuery({ messages })
    const events: SessionEvent[] = []
    new AgentSession(config, (event) => events.push(event), queryFn)
    await settle()
    expect(events.map((e) => e.type)).toEqual(['session', 'item', 'turn-end', 'closed'])
  })
})
