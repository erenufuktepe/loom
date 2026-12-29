import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ActivityPhase, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'

export type NormalizedMessage =
  | { type: 'session'; sessionId: string }
  | { type: 'delta'; text: string }
  | { type: 'item'; item: TranscriptItem }
  /** `followUp`: a message sent during the turn wasn't part of it and runs next (added by AgentSession). */
  | { type: 'turn-end'; totalCostUsd: number; isError: boolean; followUp?: boolean }
  /** What the job is doing now; the manager stamps the time. */
  | { type: 'activity'; phase: ActivityPhase; tool?: { name: string; summary: string } }
  /** Claude's guess at the user's next message, sent after a turn ends. */
  | { type: 'suggestion'; text: string }
  /** The permission mode the session reports it is in; Claude Code changes it itself (plan mode, for one). */
  | { type: 'mode'; mode: string }
  /** A subagent started; `background` when its call returns before it finishes. */
  | { type: 'agent-start'; toolUseId: string; background: boolean }

/**
 * Turns the SDK's message stream into the few shapes the UI renders.
 * Subagent traffic (parent_tool_use_id set) is kept only as one step per tool call, under the Agent call that started it.
 */
export class MessageNormalizer {
  normalize(message: SDKMessage): NormalizedMessage[] {
    switch (message.type) {
      case 'system':
        return this.fromSystem(message)
      case 'stream_event':
        return message.parent_tool_use_id === null ? this.fromStreamEvent(message.event) : []
      case 'assistant':
        return message.parent_tool_use_id === null
          ? this.fromAssistant(message.message.content)
          : this.subagentSteps(message.parent_tool_use_id, message.message.content)
      case 'user':
        return message.parent_tool_use_id === null ? this.fromUser(message.message.content) : []
      case 'result':
        return this.fromResult(message)
      case 'prompt_suggestion':
        return message.suggestion.trim() ? [{ type: 'suggestion', text: message.suggestion }] : []
      default:
        return []
    }
  }

  private fromSystem(message: Extract<SDKMessage, { type: 'system' }>): NormalizedMessage[] {
    if (message.subtype === 'init') {
      const out: NormalizedMessage[] = [{ type: 'session', sessionId: message.session_id }]
      if (message.permissionMode) out.push({ type: 'mode', mode: message.permissionMode })
      return out
    }
    if (message.subtype === 'status' && message.permissionMode) return [{ type: 'mode', mode: message.permissionMode }]
    if (message.subtype === 'task_started') {
      const agent = message.task_type === 'local_agent' || message.subagent_type !== undefined
      if (!agent || !message.tool_use_id || message.ambient || message.skip_transcript) return []
      return [{ type: 'agent-start', toolUseId: message.tool_use_id, background: message.is_backgrounded === true }]
    }
    if (message.subtype === 'task_notification') {
      if (!message.tool_use_id || message.ambient) return []
      const item: TranscriptItem = {
        kind: 'agent-end',
        parentId: message.tool_use_id,
        status: message.status,
        toolUses: message.usage?.tool_uses ?? null,
        durationMs: message.usage?.duration_ms ?? null,
      }
      return [{ type: 'item', item }]
    }
    return []
  }

  private subagentSteps(parentId: string, content: Extract<SDKMessage, { type: 'assistant' }>['message']['content']): NormalizedMessage[] {
    return content.flatMap((block): NormalizedMessage[] =>
      block.type === 'tool_use'
        ? [{ type: 'item', item: { kind: 'agent-step', parentId, name: block.name, summary: toolSummary(block.input) } }]
        : [],
    )
  }

  private fromStreamEvent(event: Extract<SDKMessage, { type: 'stream_event' }>['event']): NormalizedMessage[] {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      return [{ type: 'activity', phase: 'writing' }, { type: 'delta', text: event.delta.text }]
    }
    if (event.type === 'content_block_start' && THINKING_BLOCKS.has(event.content_block.type)) {
      return [{ type: 'activity', phase: 'thinking' }]
    }
    return []
  }

  private fromAssistant(content: Extract<SDKMessage, { type: 'assistant' }>['message']['content']): NormalizedMessage[] {
    const out: NormalizedMessage[] = []
    for (const block of content) {
      if (block.type === 'text' && block.text.trim()) {
        out.push({ type: 'item', item: { kind: 'assistant', text: block.text } })
      } else if (block.type === 'tool_use') {
        out.push({ type: 'item', item: { kind: 'tool-use', id: block.id, name: block.name, input: block.input } })
        out.push({ type: 'activity', phase: 'tool', tool: { name: block.name, summary: toolSummary(block.input) } })
      }
    }
    return out
  }

  private fromUser(content: Extract<SDKMessage, { type: 'user' }>['message']['content']): NormalizedMessage[] {
    if (typeof content === 'string') return []
    const out: NormalizedMessage[] = []
    for (const block of content) {
      if (block.type !== 'tool_result') continue
      out.push({
        type: 'item',
        item: {
          kind: 'tool-result',
          toolUseId: block.tool_use_id,
          text: toolResultText(block.content),
          isError: block.is_error ?? false,
        },
      })
    }
    // Claude reads the results next.
    if (out.length > 0) out.push({ type: 'activity', phase: 'thinking' })
    return out
  }

  private fromResult(message: Extract<SDKMessage, { type: 'result' }>): NormalizedMessage[] {
    const isError = message.subtype !== 'success' || message.is_error
    const out: NormalizedMessage[] = []
    if (message.subtype !== 'success' && message.errors.length > 0) {
      out.push({ type: 'item', item: { kind: 'error', message: message.errors.join('\n') } })
    }
    out.push({
      type: 'item',
      item: { kind: 'result', costUsd: message.total_cost_usd, durationMs: message.duration_ms, isError },
    })
    out.push({ type: 'turn-end', totalCostUsd: message.total_cost_usd, isError })
    return out
  }
}

const THINKING_BLOCKS = new Set(['thinking', 'redacted_thinking'])

/** Longer tool results keep their start and end: each one is stored, sent to the window and rendered whole. */
export const MAX_RESULT_CHARS = 100_000

export function toolResultText(content: unknown): string {
  const text = joinedText(content)
  if (text.length <= MAX_RESULT_CHARS) return text
  const end = MAX_RESULT_CHARS / 5
  const start = MAX_RESULT_CHARS - end
  return `${text.slice(0, start)}\n\n… ${text.length - MAX_RESULT_CHARS} characters left out …\n\n${text.slice(-end)}`
}

function joinedText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part: { type?: string; text?: string }) => (part.type === 'text' ? (part.text ?? '') : `[${part.type}]`))
    .join('\n')
}
