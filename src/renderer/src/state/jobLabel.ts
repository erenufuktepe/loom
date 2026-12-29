import type { Job, JobActivity, TranscriptEntry, TurnOutcome } from '@shared/models'

/** `short` for the sidebar, `line` for the status line and the dot's hover text; `live` while the turn is underway. */
export interface JobLabel {
  short: string
  line: string
  live: boolean
}

const ENDED: Record<TurnOutcome, JobLabel> = {
  done: { short: 'done', line: 'Done', live: false },
  stopped: { short: 'stopped', line: 'Stopped', live: false },
  failed: { short: 'failed', line: 'Failed', live: false },
}

/** The one place that words a job's state, so the status line, sidebar and dot never disagree. */
export function jobLabel(job: Job, activity: JobActivity | undefined): JobLabel {
  switch (job.status) {
    case 'needs-approval':
      return { short: 'needs you', line: 'Waiting for your approval', live: true }
    case 'queued':
      return { short: 'queued', line: 'Queued: waiting for a free slot', live: true }
    case 'running':
      return { short: 'working', line: runningLine(activity), live: true }
    case 'failed':
      return ENDED.failed
    case 'idle':
      return job.lastOutcome ? ENDED[job.lastOutcome] : { short: '', line: '', live: false }
  }
}

function runningLine(activity: JobActivity | undefined): string {
  if (activity?.phase === 'tool' && activity.tool) return `Running \`${activity.tool.summary || activity.tool.name}\`…`
  if (activity?.phase === 'writing') return 'Writing…'
  return 'Thinking…'
}

/** Whether the last message can be sent again: its turn failed or was stopped, and nothing runs. */
export function canRetry(job: Job | undefined, entries: TranscriptEntry[] | undefined): boolean {
  if (!job || (job.status !== 'idle' && job.status !== 'failed')) return false
  if (job.lastOutcome !== 'failed' && job.lastOutcome !== 'stopped') return false
  return entries?.some(({ item }) => item.kind === 'user') ?? false
}

/** "42s", "1m 12s", "1h 3m". */
export function formatDuration(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
