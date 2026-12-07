import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { TranscriptItem } from '@shared/models'

export type NormalizedMessage =
  | { type: 'session'; sessionId: string }
  | { type: 'delta'; text: string }
  | { type: 'item'; item: TranscriptItem }
  | { type: 'turn-end'; totalCostUsd: number; isError: boolean }

/**
 * Turns the SDK's message stream into the few shapes the UI renders.
 * Subagent traffic (parent_tool_use_id set) is folded into its parent tool call and not shown.
 */
export class MessageNormalizer {
  normalize(message: SDKMessage): NormalizedMessage[] {
    switch (message.type) {
      case 'system':
        return message.subtype === 'init' ? [{ type: 'session', sessionId: message.session_id }] : []
      case 'stream_event':
        return message.parent_tool_use_id === null ? this.fromStreamEvent(message.event) : []
      case 'assistant':
        return message.parent_tool_use_id === null ? this.fromAssistant(message.message.content) : []
      case 'user':
        return message.parent_tool_use_id === null ? this.fromUser(message.message.content) : []
      case 'result':
        return this.fromResult(message)
      default:
        return []
    }
  }

  private fromStreamEvent(event: Extract<SDKMessage, { type: 'stream_event' }>['event']): NormalizedMessage[] {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      return [{ type: 'delta', text: event.delta.text }]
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

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part: { type?: string; text?: string }) => (part.type === 'text' ? (part.text ?? '') : `[${part.type}]`))
    .join('\n')
}
