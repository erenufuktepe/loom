import { useState } from 'react'
import { parseStandup } from '../state/standupFormat'
import { useLoom } from '../state/store'
import { ChevronIcon, RefreshIcon } from './Icons'

/**
 * Your standup, written by your `/scrum:daily` skill (draft mode) in a background job: once a day when the panel first
 * shows, again with the button. Post asks that job to reply with it in today's standup thread. Without that skill, or
 * before it's known whether it's there, nothing shows.
 */
export function StandupPanel() {
  const [open, setOpen] = useState(true)
  const starting = useLoom((s) => s.standupStarting)
  const missing = useLoom((s) => s.standupMissing)
  const error = useLoom((s) => s.standupError)
  const draft = useLoom((s) => s.standupDraft)
  const post = useLoom((s) => s.standupPost)
  const jobId = useLoom((s) => s.standupJobId)
  const job = useLoom((s) => (s.standupJobId ? s.jobs[s.standupJobId] : undefined))
  const writeStandup = useLoom((s) => s.writeStandup)
  const postStandup = useLoom((s) => s.postStandup)
  const openJob = useLoom((s) => s.openJob)

  if (missing || (!jobId && !error)) return null
  const posting = post?.status === 'posting'
  const busy = job?.status === 'running' || job?.status === 'queued'
  const working = starting || busy || job?.status === 'needs-approval'

  return (
    <section className="home-section standup">
      <div className="home-section-head">
        <h2>
          <button className="standup-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
            Standup
            <ChevronIcon open={open} size={14} />
          </button>
        </h2>
        <span className="home-section-action">
          {open && draft !== null && post?.status !== 'posted' && (
            <button className="small" onClick={() => void postStandup()} disabled={working || posting}>
              {post?.status === 'not-posted' ? 'Try posting again' : 'Post to thread'}
            </button>
          )}
          <button
            className="icon-button"
            onClick={() => void writeStandup()}
            disabled={working}
            title="Write the standup again (runs /scrum:daily draft)"
            aria-label="Write the standup again"
          >
            <RefreshIcon size={14} />
          </button>
        </span>
      </div>
      {open && (
        <div className="standup-body">
          {(starting || busy) && (
            <p className="muted" role="status">
              {posting ? 'Posting in the standup thread…' : 'Writing your standup…'}
            </p>
          )}
          {job?.status === 'needs-approval' && (
            <p>
              The standup waits for your approval.{' '}
              {jobId && (
                <button className="link" onClick={() => void openJob(jobId)}>
                  Open the job
                </button>
              )}
            </p>
          )}
          {!working && (job?.status === 'failed' || error) && (
            <p className="muted">
              Couldn't write the standup. {error}{' '}
              <button className="link" onClick={() => void writeStandup()}>
                Try again
              </button>
            </p>
          )}
          {draft !== null && <StandupPost text={draft} />}
          {post?.status === 'posted' && (
            <p className="muted">
              Posted in the thread ·{' '}
              <a href={post.link} target="_blank" rel="noreferrer">
                View in Slack
              </a>
            </p>
          )}
          {post?.status === 'not-posted' && <p className="error-text">Not posted: {post.message}</p>}
        </div>
      )}
    </section>
  )
}

/** The post with its headings and bullets, as plain text: exactly what gets posted. */
function StandupPost({ text }: { text: string }) {
  return (
    <div className="standup-post">
      {parseStandup(text).map((section, index) => (
        <div key={index} className="standup-section">
          {section.heading && <h3>{section.heading}</h3>}
          <ul>
            {section.items.map((item, itemIndex) => (
              <li key={itemIndex}>{item}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
