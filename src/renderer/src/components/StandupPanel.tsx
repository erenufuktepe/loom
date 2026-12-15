import { useState } from 'react'
import { cardKeyParts, parseStandup } from '../state/standupFormat'
import { useLoom } from '../state/store'
import { ChevronIcon } from './Icons'

/**
 * Your standup, written by your `/scrum:daily` skill (draft mode) in a background job: once a day when the panel first
 * shows, again on ↻. Post asks that job to reply with it in today's standup thread.
 */
export function StandupPanel() {
  const [open, setOpen] = useState(true)
  const starting = useLoom((s) => s.standupStarting)
  const error = useLoom((s) => s.standupError)
  const draft = useLoom((s) => s.standupDraft)
  const post = useLoom((s) => s.standupPost)
  const jobId = useLoom((s) => s.standupJobId)
  const job = useLoom((s) => (s.standupJobId ? s.jobs[s.standupJobId] : undefined))
  const jiraSiteUrl = useLoom((s) => (s.jira?.state === 'connected' ? s.jira.site.url : null))
  const writeStandup = useLoom((s) => s.writeStandup)
  const postStandup = useLoom((s) => s.postStandup)
  const openJob = useLoom((s) => s.openJob)

  const posting = post?.status === 'posting'
  const busy = job?.status === 'running' || job?.status === 'queued'
  const working = starting || busy || job?.status === 'needs-approval'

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
          <span className={working && !posting ? 'spin' : undefined}>↻</span>
        </button>
      </div>
      {open && (
        <div className="panel-note standup-draft">
          {(starting || busy) && <p className="muted">{posting ? 'Posting in the standup thread…' : 'Writing your standup…'}</p>}
          {job?.status === 'needs-approval' && (
            <p className="muted">
              Waiting for your approval.{' '}
              {jobId && (
                <button className="link" onClick={() => void openJob(jobId)}>
                  Open the job
                </button>
              )}
            </p>
          )}
          {job?.status === 'failed' && <p className="error-text">The standup job failed. Press ↻ to try again.</p>}
          {error && <p className="error-text">{error}</p>}
          {draft !== null && <StandupPost text={draft} jiraSiteUrl={jiraSiteUrl} />}
          {post?.status === 'posted' && (
            <p className="standup-posted">
              Posted in the thread ·{' '}
              <a href={post.link} target="_blank" rel="noreferrer">
                View in Slack
              </a>
            </p>
          )}
          {post?.status === 'not-posted' && <p className="error-text">Not posted: {post.message}</p>}
          {draft !== null && post?.status !== 'posted' && (
            <div className="standup-actions">
              <button className="small" onClick={() => void postStandup()} disabled={working || posting}>
                {post?.status === 'not-posted' ? 'Try posting again' : 'Post to thread'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** The post with its headings and bullets, card keys linked to Jira when a site is connected. */
function StandupPost({ text, jiraSiteUrl }: { text: string; jiraSiteUrl: string | null }) {
  return (
    <div className="standup-post">
      {parseStandup(text).map((section, index) => (
        <div key={index} className="standup-section">
          {section.heading && <h4>{section.heading}</h4>}
          <ul>
            {section.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                {cardKeyParts(item).map((part, partIndex) =>
                  'key' in part && jiraSiteUrl ? (
                    <a key={partIndex} className="card-key" href={`${jiraSiteUrl}/browse/${part.key}`} target="_blank" rel="noreferrer">
                      {part.key}
                    </a>
                  ) : (
                    <span key={partIndex}>{'key' in part ? part.key : part.text}</span>
                  ),
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
