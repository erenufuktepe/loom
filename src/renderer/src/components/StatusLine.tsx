import { agentsLabel, withAgents } from '../state/agents'
import { canRetry, formatDuration, jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { Elapsed } from './Elapsed'
import { WorkingIndicator } from './theme/WorkingIndicator'

/** Sits above the composer: what the job is doing and for how long while it works, then how the turn ended. */
export function StatusLine({ jobId }: { jobId: string }) {
  const job = useLoom((s) => s.jobs[jobId])
  const activity = useLoom((s) => s.activities[jobId])
  const agents = useLoom((s) => s.agents[jobId]?.length ?? 0)
  const stop = useLoom((s) => s.stop)
  const retry = useLoom((s) => s.retry)
  const retryable = useLoom((s) => canRetry(s.jobs[jobId], s.transcripts[jobId]))
  const retrying = useLoom((s) => s.retrying[jobId] ?? false)
  const label = job ? jobLabel(job, activity) : null
  if (!job || !label?.line) return null

  const started = job.turnStartedAt
  if (label.live) {
    const mark = (
      <span className="status-mark" aria-hidden>
        ✻
      </span>
    )
    return (
      <div className="status-line live" role="status">
        {job.status === 'running' ? <WorkingIndicator width={110} height={56} fallback={mark} /> : mark}
        <span>{withAgents(label.line, agents)}</span>
        {started !== null && (
          <span className="muted">
            <Elapsed since={started} />
          </span>
        )}
        <button className="ghost small" onClick={() => void stop(jobId)} title="Interrupt this job">
          Stop
        </button>
      </div>
    )
  }
  const done = job.lastOutcome === 'done'
  return (
    <div className={`status-line ended ${job.lastOutcome ?? ''}`} role="status">
      {done ? `✓ Done${started !== null ? ` in ${formatDuration(job.updatedAt - started)}` : ''}` : label.line}
      {retryable && (
        <button
          className="ghost small"
          onClick={() => void retry(jobId)}
          disabled={retrying}
          title="Send your last message again"
        >
          Retry
        </button>
      )}
      {/* Background subagents keep going after the turn. */}
      {agents > 0 && <span className="muted"> · {agentsLabel(agents)} still working</span>}
    </div>
  )
}
