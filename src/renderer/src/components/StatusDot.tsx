import type { JobStatus } from '@shared/models'

const LABELS: Record<JobStatus, string> = {
  idle: 'Idle',
  queued: 'Queued',
  running: 'Running',
  'needs-approval': 'Needs approval',
  failed: 'Failed',
}

/** `title` is the job's wording from jobLabel; the status name is the fallback. */
export function StatusDot({ status, title }: { status: JobStatus; title?: string }) {
  const text = title || LABELS[status]
  return <span className={`dot dot-${status}`} title={text} aria-label={text} />
}
