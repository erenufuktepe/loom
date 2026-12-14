import type { HostConnection, JobStatus } from '@shared/models'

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

/** A workspace's connection: green connected, blue pulse on the way, grey stopped, red unreachable, a ring idle. */
export function HostDot({ connection, title }: { connection: HostConnection; title?: string }) {
  return <span className={`dot host-${connection}`} title={title} aria-hidden={!title} />
}
