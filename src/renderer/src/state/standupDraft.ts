import type { TranscriptEntry } from '@shared/models'

const CODE_BLOCK = /```[^\n]*\n([\s\S]*?)```/g

/**
 * The standup post in a `/scrum:daily` job: the last code block of Claude's latest reply that has one (the skill
 * shows the post in one; a later reply, such as after posting, has none), else the last reply. Null until Claude has
 * replied.
 */
export function standupDraft(entries: TranscriptEntry[]): string | null {
  const replies = entries.flatMap((entry) => (entry.item.kind === 'assistant' ? [entry.item.text] : []))
  for (const text of replies.toReversed()) {
    const last = [...text.matchAll(CODE_BLOCK)].at(-1)?.[1]
    if (last !== undefined) return last.trim()
  }
  return replies.at(-1)?.trim() ?? null
}

/** Claude's last reply in a job, trimmed; null before it has replied. */
export function lastReply(entries: TranscriptEntry[]): string | null {
  const reply = entries.findLast((entry) => entry.item.kind === 'assistant')?.item
  return reply?.kind === 'assistant' ? reply.text.trim() : null
}
