import type { Job, PermissionRequest, TranscriptEntry } from '@shared/models'
import { plainText } from '@shared/plainText'
import { toolSummary } from '@shared/toolSummary'

export const WATCH_MAX = 4

/** One line of a Watch tile: a tool step (its `tool`, with what it works on as `text`), Claude's words, or your message. */
export interface TileLine {
  key: string
  kind: 'tool' | 'say' | 'you' | 'error'
  text: string
  tool?: string
}

/** Jobs Watch offers: needing you first, then working, then the rest by last activity. */
export function watchCandidates(jobs: Job[], visibleProjectIds: Set<string>, limit = 30): Job[] {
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

/** `inId` in the place of `outId`. */
export function swapWatched(picked: string[], outId: string, inId: string): string[] {
  return picked.filter((id) => id !== inId).map((id) => (id === outId ? inId : id))
}

/**
 * The tiles' order: jobs already on screen keep their place and new ones take the free ones, so a job that starts
 * needing you never moves another tile's Allow under your pointer. The same array when nothing changed.
 */
export function keepPlaces(places: string[], ids: string[]): string[] {
  const wanted = new Set(ids)
  const old = new Set(places)
  const arriving = ids.filter((id) => !old.has(id))
  const kept = places.flatMap((id) => (wanted.has(id) ? id : (arriving.shift() ?? []))).concat(arriving)
  return kept.length === places.length && kept.every((id, at) => id === places[at]) ? places : kept
}

/** All of what a permission request would do: the command, file or address itself, then its other fields. */
export function askDetails(request: PermissionRequest): { main: string; rest: string } {
  const { description: _shownAbove, ...input } = request.input
  const key = ['command', 'file_path', 'path', 'url', 'pattern'].find((name) => {
    const value = input[name]
    return typeof value === 'string' && value.trim() !== ''
  })
  const rest = Object.entries(input)
    .filter(([name, value]) => name !== key && value !== null && value !== undefined)
    .map(([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  return { main: key ? (input[key] as string).trim() : '', rest: rest.join('\n') }
}

/** The lines without the tool steps that wait for your answer: the question below them says the same. */
export function withoutAsked(lines: TileLine[], asks: PermissionRequest[]): TileLine[] {
  const asked = new Set(asks.map((request) => `${request.toolName} ${toolSummary(request.input)}`))
  return lines.filter((line) => line.kind !== 'tool' || !asked.has(`${line.tool} ${line.text}`))
}

/** The last `limit` lines of a conversation, for a tile; Claude's text keeps its last paragraph, without Markdown. */
export function tileLines(entries: TranscriptEntry[], limit = 8): TileLine[] {
  const lines: TileLine[] = []
  // From the end, so a long conversation costs no more than a short one.
  for (let at = entries.length - 1; at >= 0 && lines.length < limit; at--) {
    const { seq, item } = entries[at]!
    const key = String(seq)
    if (item.kind === 'tool-use') {
      lines.push({ key, kind: 'tool', tool: item.name, text: toolSummary(item.input) })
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
