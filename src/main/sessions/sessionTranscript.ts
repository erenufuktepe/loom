import type { ExternalSession, TranscriptItem } from '@shared/models'
import { toolResultText } from '../agent/MessageNormalizer'

/** How much of the first prompt a picker row shows. */
const PROMPT_CHARS = 200

interface Line {
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  isCompactSummary?: boolean
  isVisibleInTranscriptOnly?: boolean
  isApiErrorMessage?: boolean
  gitBranch?: string
  aiTitle?: string
  customTitle?: string
  message?: { content?: unknown }
}

interface Block {
  type?: string
  text?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}

/**
 * A picker row for a Claude Code session, from its transcript (whole, or the parts a workspace sends): the first
 * prompt you typed, the latest /rename or AI title, the latest branch. Null when it holds no prompt of yours.
 */
export function summarizeSession(sessionId: string, text: string, lastActiveAt: number): ExternalSession | null {
  let firstPrompt: string | null = null
  let aiTitle: string | null = null
  let customTitle: string | null = null
  let branch: string | null = null
  for (const line of lines(text)) {
    if (line.type === 'custom-title' && line.customTitle?.trim()) customTitle = line.customTitle.trim()
    if (line.type === 'ai-title' && line.aiTitle?.trim()) aiTitle = line.aiTitle.trim()
    if (line.type !== 'user' || synthetic(line)) continue
    if (line.gitBranch && line.gitBranch !== 'HEAD') branch = line.gitBranch
    firstPrompt ??= userText(line.message?.content)
  }
  if (!firstPrompt) return null
  return { sessionId, title: customTitle ?? aiTitle, firstPrompt: firstPrompt.slice(0, PROMPT_CHARS), branch, lastActiveAt }
}

/** The conversation Loom shows for an imported session: your prompts, Claude's replies, tool calls and results. */
export function importTranscript(text: string): TranscriptItem[] {
  const items: TranscriptItem[] = []
  for (const line of lines(text)) {
    if ((line.type !== 'user' && line.type !== 'assistant') || synthetic(line)) continue
    const content = line.message?.content
    if (line.type === 'user') {
      const prompt = userText(content)
      if (prompt) items.push({ kind: 'user', text: prompt })
      for (const block of blocks(content)) {
        if (block.type === 'tool_result' && block.tool_use_id) {
          items.push({
            kind: 'tool-result',
            toolUseId: block.tool_use_id,
            text: toolResultText(block.content),
            isError: block.is_error ?? false,
          })
        }
      }
      continue
    }
    for (const block of blocks(content)) {
      if (block.type === 'text' && block.text?.trim()) items.push({ kind: 'assistant', text: block.text })
      if (block.type === 'tool_use' && block.id && block.name) {
        items.push({ kind: 'tool-use', id: block.id, name: block.name, input: block.input })
      }
    }
  }
  return items
}

function* lines(text: string): Generator<Line> {
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue
    try {
      const value = JSON.parse(raw) as unknown
      if (value && typeof value === 'object') yield value as Line
    } catch {
      // A cut-off or foreign line.
    }
  }
}

/** Lines Claude Code writes that aren't the conversation: meta notes, sub-agents, summaries, API errors. */
function synthetic(line: Line): boolean {
  return Boolean(
    line.isMeta || line.isSidechain || line.isCompactSummary || line.isVisibleInTranscriptOnly || line.isApiErrorMessage,
  )
}

function blocks(content: unknown): Block[] {
  return Array.isArray(content) ? (content.filter((block) => block && typeof block === 'object') as Block[]) : []
}

/** What you typed: plain text, a slash command as `/name args`; null for tool results and Claude Code's own notes. */
function userText(content: unknown): string | null {
  const text = (
    typeof content === 'string'
      ? content
      : blocks(content)
          .flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
          .join('\n')
  ).trim()
  if (!text) return null
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)
  if (command) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1]?.trim()
    return [command[1]!.trim(), args].filter(Boolean).join(' ')
  }
  if (text.startsWith('<') || text.startsWith('[Request interrupted')) return null
  return text
}
