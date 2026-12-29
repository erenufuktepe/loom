import type { Job, TranscriptEntry } from '@shared/models'
import { plainText } from '@shared/plainText'
import { toolSummary } from '@shared/toolSummary'

export const WATCH_MAX = 4

/** One line of a Watch tile: a tool step (dim), Claude's words, or your message. */
export interface TileLine {
  key: string
  kind: 'tool' | 'say' | 'you' | 'error'
  text: string
}

/** Jobs offered as Watch chips: needing you first, then working, then the rest by last activity. */
export function watchCandidates(jobs: Job[], visibleProjectIds: Set<string>, limit = 12): Job[] {
  const rank = (job: Job) => (job.status === 'needs-approval' ? 0 : job.status === 'running' || job.status === 'queued' ? 1 : 2)
  return jobs
    .filter((job) => visibleProjectIds.has(job.projectId))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
    .slice(0, limit)
}

/** The tiles shown: your picks that still exist, or with none picked the first candidates. */
export function watchedJobs(picked: string[], candidates: Job[], jobs: Record<string, Job>): Job[] {
  const chosen = picked.flatMap((id) => (jobs[id] ? [jobs[id]] : []))
  return chosen.length > 0 ? chosen : candidates.slice(0, WATCH_MAX)
}

/** Adds or removes a job; past the maximum the oldest pick makes room. */
export function toggleWatched(picked: string[], jobId: string, max = WATCH_MAX): string[] {
  if (picked.includes(jobId)) return picked.filter((id) => id !== jobId)
  return [...picked, jobId].slice(-max)
}

/** The last `limit` lines of a conversation, for a tile; Claude's text keeps its last paragraph, without Markdown. */
export function tileLines(entries: TranscriptEntry[], limit = 8): TileLine[] {
  const lines: TileLine[] = []
  // From the end, so a long conversation costs no more than a short one.
  for (let at = entries.length - 1; at >= 0 && lines.length < limit; at--) {
    const { seq, item } = entries[at]!
    const key = String(seq)
    if (item.kind === 'tool-use') {
      const detail = toolSummary(item.input)
      lines.push({ key, kind: 'tool', text: detail ? `${item.name} ${detail}` : item.name })
    } else if (item.kind === 'assistant' && item.text.trim()) {
      lines.push({ key, kind: 'say', text: lastParagraph(item.text) })
    } else if (item.kind === 'user' && (item.text.trim() || item.attachments?.length)) {
      const names = item.attachments?.map((file) => file.name).join(', ') ?? ''
      lines.push({ key, kind: 'you', text: firstLine(item.text) || names })
    } else if (item.kind === 'error') {
      lines.push({ key, kind: 'error', text: item.message })
    }
  }
  return lines.reverse()
}

function lastParagraph(text: string): string {
  for (const part of text.trim().split(/\n\s*\n/).reverse()) {
    const plain = plainText(part, { part: true }).trim()
    // The last part may be only the end of a code block.
    if (plain) return plain
  }
  return ''
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]!
}
