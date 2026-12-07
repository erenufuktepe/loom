import type { JobStatus } from '@shared/models'

const LABELS: Record<JobStatus, string> = {
  idle: 'Idle',
  queued: 'Queued',
  running: 'Running',
  'needs-approval': 'Needs approval',
  failed: 'Failed',
}

export function StatusDot({ status }: { status: JobStatus }) {
  return <span className={`dot dot-${status}`} title={LABELS[status]} aria-label={LABELS[status]} />
}
