import type { StandupSession } from '@shared/models'
import { transcriptTitles } from '../agent/SessionTitles'

export const MAX_PROMPTS = 12
export const PROMPT_CHARS = 300
export const REPLY_CHARS = 600

export type TranscriptDigest = Omit<StandupSession, 'hostId' | 'hostLabel' | 'sessionId'>

interface Entry {
  type?: unknown
  timestamp?: unknown
  cwd?: unknown
  gitBranch?: unknown
  isMeta?: unknown
  isSidechain?: unknown
  isCompactSummary?: unknown
  isVisibleInTranscriptOnly?: unknown
  isApiErrorMessage?: unknown
  message?: { content?: unknown }
}

/**
 * What a Claude Code transcript shows the user did since `since`: their prompts (not tool results, meta lines,
 * subagent lines or slash-command wrappers), Claude's last reply, the folder and branch, and the session's title.
 * Null when nothing happened in the window. Lines that don't parse (a cut-off first line) are skipped.
 */
export function digestTranscript(text: string, since: number): TranscriptDigest | null {
  const prompts: string[] = []
  let lastReply: string | null = null
  let lastActiveAt = 0
  let folder = ''
  let branch: string | null = null
  for (const line of text.split('\n')) {
    if (!line.includes('"timestamp"')) continue
    let entry: Entry
    try {
      entry = JSON.parse(line) as Entry
    } catch {
      continue
    }
    if (entry.type !== 'user' && entry.type !== 'assistant') continue
    if (typeof entry.cwd === 'string') folder = entry.cwd
    if (typeof entry.gitBranch === 'string' && entry.gitBranch) branch = entry.gitBranch
    const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN
    if (!(at >= since) || isSynthetic(entry)) continue
    const said = textOf(entry.message?.content)
    if (entry.type === 'assistant') {
      if (said) lastReply = said
    } else if (said && !said.startsWith('<') && !said.startsWith('[Request interrupted')) {
      prompts.push(said)
    } else {
      continue
    }
    lastActiveAt = Math.max(lastActiveAt, at)
  }
  if (prompts.length === 0 && lastReply === null) return null
  const { customTitle, aiTitle } = transcriptTitles(text)
  return {
    folder,
    branch,
    title: customTitle ?? aiTitle ?? null,
    prompts: prompts.slice(-MAX_PROMPTS).map((prompt) => cut(prompt, PROMPT_CHARS)),
    lastReply: lastReply === null ? null : cut(lastReply, REPLY_CHARS),
    lastActiveAt,
  }
}

/** Lines Claude Code writes itself: meta, subagents, compact summaries, transcript-only notes and API errors. */
function isSynthetic(entry: Entry): boolean {
  return (
    entry.isMeta === true ||
    entry.isSidechain === true ||
    entry.isCompactSummary === true ||
    entry.isVisibleInTranscriptOnly === true ||
    entry.isApiErrorMessage === true
  )
}

/** A message's text: the string itself, or its `text` blocks joined; tool results and thinking count as none. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((block): block is { type: 'text'; text: string } => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

function cut(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}
