import type { TranscriptEntry } from '@shared/models'

const CODE_BLOCK = /```[^\n]*\n([\s\S]*?)```/g

/**
 * The standup post in a `/scrum:daily` job: the last code block of Claude's last reply (the skill shows the post in
 * one), else that whole reply. Null until Claude has replied.
 */
export function standupDraft(entries: TranscriptEntry[]): string | null {
  const reply = entries.findLast((entry) => entry.item.kind === 'assistant')?.item
  if (reply?.kind !== 'assistant') return null
  const blocks = [...reply.text.matchAll(CODE_BLOCK)]
  const last = blocks.at(-1)?.[1]
  return (last ?? reply.text).trim()
}
