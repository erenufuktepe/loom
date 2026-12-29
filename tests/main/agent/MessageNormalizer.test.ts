import { describe, expect, it } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { MAX_RESULT_CHARS, MessageNormalizer, toolResultText } from '../../../src/main/agent/MessageNormalizer'

const normalizer = new MessageNormalizer()
const sdk = (message: object) => message as SDKMessage

describe('MessageNormalizer', () => {
  it('turns a prompt suggestion into a suggestion event', () => {
    const message = sdk({ type: 'prompt_suggestion', suggestion: 'run the tests', uuid: 'u', session_id: 's' })
    expect(normalizer.normalize(message)).toEqual([{ type: 'suggestion', text: 'run the tests' }])
  })

  it('reads the session id from the init message', () => {
    expect(normalizer.normalize(sdk({ type: 'system', subtype: 'init', session_id: 's-1' }))).toEqual([
      { type: 'session', sessionId: 's-1' },
    ])
  })

  it("reports the session's permission mode from the init and status messages", () => {
    expect(normalizer.normalize(sdk({ type: 'system', subtype: 'init', session_id: 's-1', permissionMode: 'plan' }))).toEqual([
      { type: 'session', sessionId: 's-1' },
      { type: 'mode', mode: 'plan' },
    ])
    const status = { type: 'system', subtype: 'status', status: null, session_id: 's-1', uuid: 'u' }
    expect(normalizer.normalize(sdk({ ...status, permissionMode: 'acceptEdits' }))).toEqual([
      { type: 'mode', mode: 'acceptEdits' },
    ])
    expect(normalizer.normalize(sdk(status))).toEqual([])
  })

  it('passes text deltas through, top level only', () => {
    const delta = { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } }
    expect(normalizer.normalize(sdk({ type: 'stream_event', parent_tool_use_id: null, event: delta }))).toEqual([
      { type: 'activity', phase: 'writing' },
      { type: 'delta', text: 'Hi' },
    ])
    expect(normalizer.normalize(sdk({ type: 'stream_event', parent_tool_use_id: 'tu', event: delta }))).toEqual([])
  })

  it('reports thinking when a thinking block starts', () => {
    for (const type of ['thinking', 'redacted_thinking']) {
      const event = { type: 'content_block_start', index: 0, content_block: { type } }
      expect(normalizer.normalize(sdk({ type: 'stream_event', parent_tool_use_id: null, event }))).toEqual([
        { type: 'activity', phase: 'thinking' },
      ])
    }
    const text = { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }
    expect(normalizer.normalize(sdk({ type: 'stream_event', parent_tool_use_id: null, event: text }))).toEqual([])
  })

  it('reports the running tool after its call', () => {
    const message = sdk({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id: 'tu-9', name: 'Bash', input: { command: 'npm test' } }] },
    })
    expect(normalizer.normalize(message).at(-1)).toEqual({
      type: 'activity',
      phase: 'tool',
      tool: { name: 'Bash', summary: 'npm test' },
    })
  })

  it('splits an assistant message into text and tool calls, dropping blank text and thinking', () => {
    const message = sdk({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'Looking.' },
          { type: 'text', text: '  ' },
          { type: 'tool_use', id: 'tu-1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
    })
    expect(normalizer.normalize(message)).toEqual([
      { type: 'item', item: { kind: 'assistant', text: 'Looking.' } },
      { type: 'item', item: { kind: 'tool-use', id: 'tu-1', name: 'Bash', input: { command: 'ls' } } },
      { type: 'activity', phase: 'tool', tool: { name: 'Bash', summary: 'ls' } },
    ])
  })

  it('reads tool results, string or block content', () => {
    const message = sdk({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu-1', content: 'a.txt' },
          { type: 'tool_result', tool_use_id: 'tu-2', is_error: true, content: [{ type: 'text', text: 'no' }, { type: 'image' }] },
        ],
      },
    })
    expect(normalizer.normalize(message)).toEqual([
      { type: 'item', item: { kind: 'tool-result', toolUseId: 'tu-1', text: 'a.txt', isError: false } },
      { type: 'item', item: { kind: 'tool-result', toolUseId: 'tu-2', text: 'no\n[image]', isError: true } },
      { type: 'activity', phase: 'thinking' },
    ])
  })

  it('ignores subagent traffic and plain user echoes', () => {
    expect(normalizer.normalize(sdk({ type: 'assistant', parent_tool_use_id: 'tu', message: { content: [] } }))).toEqual([])
    expect(normalizer.normalize(sdk({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'hi' } }))).toEqual([])
  })

  it('ends a successful turn with its cost', () => {
    const result = sdk({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.12, duration_ms: 3400 })
    expect(normalizer.normalize(result)).toEqual([
      { type: 'item', item: { kind: 'result', costUsd: 0.12, durationMs: 3400, isError: false } },
      { type: 'turn-end', totalCostUsd: 0.12, isError: false },
    ])
  })

  it('reports the errors of a failed turn', () => {
    const result = sdk({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['boom'],
      total_cost_usd: 0,
      duration_ms: 10,
    })
    expect(normalizer.normalize(result)).toEqual([
      { type: 'item', item: { kind: 'error', message: 'boom' } },
      { type: 'item', item: { kind: 'result', costUsd: 0, durationMs: 10, isError: true } },
      { type: 'turn-end', totalCostUsd: 0, isError: true },
    ])
  })

  it("keeps a subagent's tool calls as steps under its Agent call, and nothing else it says", () => {
    const message = sdk({
      type: 'assistant',
      parent_tool_use_id: 'agent-1',
      message: {
        content: [
          { type: 'text', text: 'Looking around' },
          { type: 'tool_use', id: 'x', name: 'Read', input: { file_path: 'src/cart.ts' } },
        ],
      },
    })
    expect(normalizer.normalize(message)).toEqual([
      { type: 'item', item: { kind: 'agent-step', parentId: 'agent-1', name: 'Read', summary: 'src/cart.ts' } },
    ])
  })

  it('reports a started subagent, and whether it runs in the background', () => {
    const started = { type: 'system', subtype: 'task_started', task_id: 'k', tool_use_id: 'agent-1', description: 'd' }
    expect(normalizer.normalize(sdk({ ...started, task_type: 'local_agent', is_backgrounded: true }))).toEqual([
      { type: 'agent-start', toolUseId: 'agent-1', background: true },
    ])
    expect(normalizer.normalize(sdk({ ...started, subagent_type: 'Explore' }))).toEqual([
      { type: 'agent-start', toolUseId: 'agent-1', background: false },
    ])
    expect(normalizer.normalize(sdk({ ...started, task_type: 'local_bash' }))).toEqual([])
    expect(normalizer.normalize(sdk({ ...started, task_type: 'local_agent', ambient: true }))).toEqual([])
  })

  it("turns a task notice into the subagent's end, with its usage", () => {
    const notice = { type: 'system', subtype: 'task_notification', task_id: 'k', tool_use_id: 'agent-1', status: 'failed' }
    expect(normalizer.normalize(sdk({ ...notice, usage: { total_tokens: 1, tool_uses: 7, duration_ms: 4200 } }))).toEqual([
      { type: 'item', item: { kind: 'agent-end', parentId: 'agent-1', status: 'failed', toolUses: 7, durationMs: 4200 } },
    ])
    expect(normalizer.normalize(sdk(notice))).toEqual([
      { type: 'item', item: { kind: 'agent-end', parentId: 'agent-1', status: 'failed', toolUses: null, durationMs: null } },
    ])
    expect(normalizer.normalize(sdk({ type: 'system', subtype: 'task_notification', task_id: 'k', status: 'completed' }))).toEqual([])
  })

  it('keeps the start and end of a huge tool result', () => {
    const text = toolResultText(`first${'x'.repeat(MAX_RESULT_CHARS * 3)}last`)
    expect(text.length).toBeLessThan(MAX_RESULT_CHARS + 100)
    expect(text.startsWith('first')).toBe(true)
    expect(text.endsWith('last')).toBe(true)
    expect(text).toContain('characters left out')
    expect(toolResultText('short')).toBe('short')
  })
})
