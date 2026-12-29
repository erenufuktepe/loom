import { agentsLabel, withAgents } from '../state/agents'
import { canRetry, jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { Elapsed } from './Elapsed'
import { StatusDot } from './StatusDot'
import { WorkingIndicator } from './theme/WorkingIndicator'

/**
 * Sits above the composer, and is where a job says how it is: what it's doing and for how long while it works, or that
 * it failed or was stopped. A turn that went well says so itself, at the end of the conversation.
 */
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

  if (label.live) {
    const mark = <StatusDot status={job.status} title={label.short} />
    return (
      <div className="status-line live">
        {job.status === 'running' ? <WorkingIndicator width={110} height={56} fallback={mark} /> : mark}
        <span className="status-text" role="status">
          {withCode(withAgents(label.line, agents))}
        </span>
        {job.turnStartedAt !== null && (
          <span className="status-time">
            <Elapsed since={job.turnStartedAt} />
          </span>
        )}
        <button onClick={() => void stop(jobId)} title="Interrupt this job">
          Stop
        </button>
      </div>
    )
  }
  // Background subagents keep going after the turn.
  const crew = agents > 0 && `${agentsLabel(agents)} still working`
  if (job.lastOutcome === 'done') {
    return (
      <div className={crew ? 'status-line' : 'status-line said'} role="status">
        <span className="only-heard">Done</span>
        {crew}
      </div>
    )
  }
  return (
    <div className="status-line">
      <StatusDot status={job.status} title={label.short} />
      <span className={label.short === 'failed' ? 'status-text failed' : 'status-text'} role="status">
        {[label.line, crew].filter(Boolean).join(' · ')}
      </span>
      {retryable && (
        <button onClick={() => void retry(jobId)} disabled={retrying} title="Send your last message again">
          Retry
        </button>
      )}
    </div>
  )
}

/** The label marks what's running with backticks. */
function withCode(line: string) {
  return line.split('`').map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part))
}
