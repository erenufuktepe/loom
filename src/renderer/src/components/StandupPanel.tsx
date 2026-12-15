import { useEffect, useState } from 'react'
import type { StandupActivity, StandupPullRequest, StandupSession } from '@shared/models'
import { sinceLabel } from '@shared/standup'
import { useLoom } from '../state/store'
import { ChevronIcon } from './Icons'

/**
 * What you did since the last working day began (Claude Code sessions here and on running workspaces, PRs), and a
 * standup draft Claude writes from it on request. Nothing is posted anywhere: Copy and paste it yourself.
 */
export function StandupPanel() {
  const [open, setOpen] = useState(true)
  const standup = useLoom((s) => s.standup)
  const busy = useLoom((s) => s.standupBusy)
  const error = useLoom((s) => s.standupError)
  const loadStandup = useLoom((s) => s.loadStandup)
  return (
    <section className="panel standup">
      <div className="section-head">
        <button className="section-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          Standup
          {standup && <span className="count">{standup.sessions.length}</span>}
        </button>
        <button
          className="ghost small"
          onClick={() => void loadStandup()}
          disabled={busy}
          title="Refresh what you did"
          aria-label="Refresh Standup"
        >
          <span className={busy ? 'spin' : undefined}>↻</span>
        </button>
      </div>
      {open && (
        <>
          {!standup && busy && <p className="panel-note muted">Reading your sessions…</p>}
          {standup && <Activity standup={standup} />}
          {error && <p className="panel-note error-text">{error}</p>}
          {standup && <Draft />}
        </>
      )}
    </section>
  )
}

function Activity({ standup }: { standup: StandupActivity }) {
  const window = sinceLabel(new Date(standup.since), new Date())
  const counts = `${standup.sessions.length} session${standup.sessions.length === 1 ? '' : 's'} · ${standup.pullRequests.length} PR${standup.pullRequests.length === 1 ? '' : 's'}`
  return (
    <>
      <p className="panel-note muted">
        {window} · {counts}
      </p>
      {standup.sessions.length > 0 && (
        <ul className="card-list">
          {standup.sessions.map((session) => (
            <SessionItem key={`${session.hostId ?? 'local'}:${session.sessionId}`} session={session} />
          ))}
        </ul>
      )}
      {standup.pullRequests.length > 0 && <p className="panel-note muted standup-prs">{prLine(standup.pullRequests)}</p>}
      {standup.githubNote && <p className="panel-note muted">{standup.githubNote}</p>}
      {standup.skipped.map((skip) => (
        <p key={skip.label} className="panel-note muted">
          ⚠ {skip.label}: {skip.reason}
        </p>
      ))}
    </>
  )
}

function SessionItem({ session }: { session: StandupSession }) {
  const folder = session.folder.split(/[\\/]/).filter(Boolean).pop() ?? session.folder
  const summary = session.title ?? session.prompts[0] ?? '(no prompt)'
  return (
    <li className="card" title={[session.folder, session.branch].filter(Boolean).join(' · ')}>
      <div className="card-body">
        <span className="card-key">{folder}</span>
        <span className="card-summary">{summary}</span>
        <span className="card-status">
          {session.hostLabel && <span className="host-badge">{session.hostLabel}</span>}
          {session.branch}
        </span>
      </div>
    </li>
  )
}

function Draft() {
  const draft = useLoom((s) => s.standupDraft)
  const writing = useLoom((s) => s.standupWriting)
  const writeStandup = useLoom((s) => s.writeStandup)
  const setStandupDraft = useLoom((s) => s.setStandupDraft)
  const [style, setStyle] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const toggleStyle = async () => {
    if (style !== null) return setStyle(null)
    setStyle(await window.loom.standup.style())
  }
  const copy = async () => {
    if (draft === null) return
    await navigator.clipboard.writeText(draft)
    setCopied(true)
  }

  return (
    <div className="panel-note standup-draft">
      <div className="standup-actions">
        <button className="primary small" onClick={() => void writeStandup()} disabled={writing}>
          {writing ? 'Writing…' : draft === null ? 'Write update' : 'Write again'}
        </button>
        <button className="ghost small" onClick={() => void toggleStyle()} aria-expanded={style !== null}>
          Style…
        </button>
      </div>
      {style !== null && (
        <label className="standup-field">
          <span className="muted">Paste one of your past updates; the draft copies its shape and tone.</span>
          <textarea
            rows={6}
            value={style}
            onChange={(event) => setStyle(event.target.value)}
            onBlur={() => void window.loom.standup.setStyle(style)}
          />
        </label>
      )}
      {draft !== null && (
        <>
          <textarea
            className="standup-text"
            rows={12}
            value={draft}
            onChange={(event) => setStandupDraft(event.target.value)}
          />
          <button className="small" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </>
      )}
    </div>
  )
}

/** "merged #1, #2 · opened #3 · reviewed app#4", in that order. */
function prLine(pulls: StandupPullRequest[]): string {
  const events: StandupPullRequest['event'][] = ['merged', 'opened', 'reviewed']
  return events
    .map((event) => {
      const numbers = pulls
        .filter((pr) => pr.event === event)
        .map((pr) => `${pr.repo.split('/').pop()}#${pr.number}`)
      return numbers.length ? `${event} ${numbers.join(', ')}` : null
    })
    .filter(Boolean)
    .join(' · ')
}
