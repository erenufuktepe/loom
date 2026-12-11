import type { TranscriptEntry } from '@shared/models'

/**
 * Tool calls still waiting for a result in the current turn (after the last user message).
 * Calls from earlier turns without a result were cut off, not running.
 */
export function pendingToolIds(entries: TranscriptEntry[]): Set<string> {
  const pending = new Set<string>()
  for (const { item } of entries) {
    if (item.kind === 'user') pending.clear()
    else if (item.kind === 'tool-use') pending.add(item.id)
    else if (item.kind === 'tool-result') pending.delete(item.toolUseId)
  }
  return pending
}
