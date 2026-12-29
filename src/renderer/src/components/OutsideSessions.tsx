import { useState } from 'react'
import type { ExternalSession } from '@shared/models'
import { errorText } from '../state/hosts'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'

/** Claude Code chats started in this repo outside Loom (terminal, IDE); a click brings one in. The first `few`, then all. */
export function OutsideSessions({ projectId, few = Infinity }: { projectId: string; few?: number }) {
  const listed = useLoom((s) => s.outsideSessions[projectId])
  const loadOutsideSessions = useLoom((s) => s.loadOutsideSessions)
  const importSession = useLoom((s) => s.importSession)
  const [importing, setImporting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  const bringIn = async (session: ExternalSession) => {
    setImporting(session.sessionId)
    setError(null)
    try {
      await importSession(projectId, session)
    } catch (failure) {
      setError(errorText(failure))
      setImporting(null)
    }
  }

  if (!listed || listed.status === 'error') {
    return (
      <p className="start-note">
        {listed && <span className="error-text">{listed.message} </span>}
        <button className="link" onClick={() => void loadOutsideSessions(projectId)}>
          {listed ? 'Try again' : 'Look for them'}
        </button>
      </p>
    )
  }
  if (listed.status === 'loading') return <p className="start-note">Looking for chats…</p>
  if (listed.sessions.length === 0) return <p className="start-note">None in this repo.</p>
  const shown = all || listed.sessions.length <= few + 1 ? listed.sessions : listed.sessions.slice(0, few)
  return (
    <>
      {error && (
        <p className="start-note error-text" role="alert">
          {error}
        </p>
      )}
      <ul className="start-list">
        {shown.map((session) => (
          <li key={session.sessionId}>
            <button
              className="start-row"
              onClick={() => void bringIn(session)}
              disabled={importing !== null}
              title={session.firstPrompt}
            >
              <span className="start-title">{session.title ?? session.firstPrompt}</span>
              <span className="start-meta">
                {importing === session.sessionId
                  ? 'Bringing it in…'
                  : [session.branch, timeAgo(new Date(session.lastActiveAt).toISOString())].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length < listed.sessions.length && (
        <button className="link start-more" onClick={() => setAll(true)}>
          Show all {listed.sessions.length}
        </button>
      )}
    </>
  )
}
