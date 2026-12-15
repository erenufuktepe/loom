import { useState } from 'react'
import { useLoom } from '../state/store'
import { ChevronIcon } from './Icons'

/**
 * Your standup, written by your `/scrum:daily` skill (draft mode, never posts) in a background job: once a day when the
 * panel first shows, again on ↻. Copy it here; Open shows the job, for an approval or to ask for changes.
 */
export function StandupPanel() {
  const [open, setOpen] = useState(true)
  const [copied, setCopied] = useState(false)
  const starting = useLoom((s) => s.standupStarting)
  const error = useLoom((s) => s.standupError)
  const draft = useLoom((s) => s.standupDraft)
  const jobId = useLoom((s) => s.standupJobId)
  const job = useLoom((s) => (s.standupJobId ? s.jobs[s.standupJobId] : undefined))
  const writeStandup = useLoom((s) => s.writeStandup)
  const openJob = useLoom((s) => s.openJob)

  const writing = job?.status === 'running' || job?.status === 'queued'
  const working = starting || writing || job?.status === 'needs-approval'
  const copy = async () => {
    if (draft === null) return
    await navigator.clipboard.writeText(draft)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="panel standup">
      <div className="section-head">
        <button className="section-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          Standup
        </button>
        <button
          className="ghost small"
          onClick={() => void writeStandup()}
          disabled={working}
          title="Write the standup again (runs /scrum:daily draft)"
          aria-label="Write the standup again"
        >
          <span className={working ? 'spin' : undefined}>↻</span>
        </button>
      </div>
      {open && (
        <div className="panel-note standup-draft">
          {(starting || writing) && <p className="muted">Writing your standup…</p>}
          {job?.status === 'needs-approval' && <p className="muted">Waiting for your approval: open the job.</p>}
          {job?.status === 'failed' && <p className="error-text">The standup job failed: open it to see why.</p>}
          {error && <p className="error-text">{error}</p>}
          {draft !== null && <pre className="standup-text">{draft}</pre>}
          <div className="standup-actions">
            {draft !== null && (
              <button className="small" onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            {jobId && job && (
              <button className="ghost small" onClick={() => void openJob(jobId)} title="Show the standup job">
                Open
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
