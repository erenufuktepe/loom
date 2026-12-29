import { useState } from 'react'
import type { ExternalSession } from '@shared/models'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { Composer } from './Composer'

/** A repo's empty conversation: no job exists until the first message is sent, or a Claude Code chat is brought in. */
export function DraftChat({ projectId }: { projectId: string }) {
  const project = useLoom((s) => s.projects.find((p) => p.id === projectId))
  const startChat = useLoom((s) => s.startChat)
  const choices = useLoom((s) => s.draftChoices)
  const models = useLoom((s) => s.models[projectId])
  const setDraftChoices = useLoom((s) => s.setDraftChoices)
  if (!project) return <div className="empty">This project no longer exists.</div>

  return (
    <section className="job-view">
      <header className="job-head">
        <h2>New chat</h2>
        <span className="muted">{project.name}</span>
      </header>
      <div className="transcript draft-chat">
        <p className="muted">Ask Claude anything about {project.name}. Your first message starts the job.</p>
        <OutsideSessions projectId={projectId} />
      </div>
      <Composer
        onSend={(text, attachments) => startChat(projectId, text, attachments)}
        placeholder="Message Claude… (Enter to send, Shift+Enter for a new line)"
        autoFocus
        choices={choices}
        models={models}
        onChoices={setDraftChoices}
      />
    </section>
  )
}

/** Claude Code chats started in this repo outside Loom (terminal, IDE), listed on request; a click brings one in. */
export function OutsideSessions({ projectId }: { projectId: string }) {
  const listed = useLoom((s) => s.outsideSessions[projectId])
  const loadOutsideSessions = useLoom((s) => s.loadOutsideSessions)
  const importSession = useLoom((s) => s.importSession)
  const [importing, setImporting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const bringIn = async (session: ExternalSession) => {
    setImporting(session.sessionId)
    setError(null)
    try {
      await importSession(projectId, session)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setImporting(null)
    }
  }

  if (!listed) {
    return (
      <button className="small outside-open" onClick={() => void loadOutsideSessions(projectId)}>
        Continue a Claude Code chat started outside Loom…
      </button>
    )
  }
  return (
    <div className="outside-sessions">
      <div className="outside-head">
        <span>Claude Code chats in this repo</span>
        <button
          className="ghost small"
          onClick={() => void loadOutsideSessions(projectId)}
          disabled={listed.status === 'loading'}
          aria-label="Refresh the list"
          title="Refresh the list"
        >
          <span className={listed.status === 'loading' ? 'spin' : undefined}>↻</span>
        </button>
      </div>
      {listed.status === 'loading' && <p className="muted">Looking for chats…</p>}
      {listed.status === 'error' && <p className="error-text">{listed.message}</p>}
      {listed.status === 'ok' && listed.sessions.length === 0 && (
        <p className="muted">No chats from outside Loom in this repo.</p>
      )}
      {error && <p className="error-text">{error}</p>}
      {listed.status === 'ok' && listed.sessions.length > 0 && (
        <ul className="outside-list">
          {listed.sessions.map((session) => (
            <li key={session.sessionId}>
              <button
                className="outside-row"
                onClick={() => void bringIn(session)}
                disabled={importing !== null}
                title={session.firstPrompt}
              >
                <span className="outside-title">{session.title ?? session.firstPrompt}</span>
                <span className="outside-meta">
                  {[session.branch, timeAgo(new Date(session.lastActiveAt).toISOString())].filter(Boolean).join(' · ')}
                  {importing === session.sessionId && ' · Bringing in…'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
