import { useEffect, useState, type CSSProperties } from 'react'
import type { JiraCard } from '@shared/models'
import { statusColor } from '../state/statusColor'
import { useLoom } from '../state/store'
import { ConfirmButton } from './ConfirmButton'
import { ChevronIcon, PlusIcon } from './Icons'

const REFRESH_MS = 3 * 60_000

export function JiraPanel() {
  const jira = useLoom((s) => s.jira)
  const [open, setOpen] = useState(true)
  if (!jira) return null
  return (
    <section className="jira">
      <JiraHeader open={open} onToggle={() => setOpen(!open)} />
      {open && <JiraBody />}
    </section>
  )
}

function JiraHeader({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const busy = useLoom((s) => s.jiraBusy)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const disconnectJira = useLoom((s) => s.disconnectJira)
  const site = jira?.state === 'connected' ? jira.site : null

  return (
    <div className="section-head">
      <button className="section-toggle" onClick={onToggle} aria-expanded={open}>
        <ChevronIcon open={open} />
        Jira
        {cards.status === 'ready' && <span className="count">{cards.cards.length}</span>}
      </button>
      {site && (
        <>
          <button
            className="ghost small"
            onClick={() => void loadJiraCards(true)}
            disabled={busy}
            title={`Refresh · ${site.name}`}
            aria-label="Refresh Jira cards"
          >
            <span className={busy ? 'spin' : undefined}>↻</span>
          </button>
          <ConfirmButton
            label="⏻"
            confirmLabel="Sign out?"
            title="Sign out of Jira"
            className="ghost small"
            onConfirm={disconnectJira}
          />
        </>
      )}
    </div>
  )
}

function JiraBody() {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const connectJira = useLoom((s) => s.connectJira)
  const cancelJira = useLoom((s) => s.cancelJira)
  const selectJiraSite = useLoom((s) => s.selectJiraSite)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const connected = jira?.state === 'connected'

  useEffect(() => {
    if (!connected) return
    const timer = setInterval(() => void loadJiraCards(false), REFRESH_MS)
    return () => clearInterval(timer)
  }, [connected, loadJiraCards])

  if (!jira) return null
  switch (jira.state) {
    case 'disconnected':
      return (
        <div className="jira-note">
          <p className="muted">See the cards assigned to you, to do and in progress, and start jobs from them.</p>
          {jira.message && <p className="error-text">{jira.message}</p>}
          <button onClick={() => void connectJira()}>Connect Jira</button>
        </div>
      )
    case 'connecting':
      return (
        <div className="jira-note">
          <p className="muted">Finish signing in to Atlassian in your browser…</p>
          <button className="ghost" onClick={() => void cancelJira()}>
            Cancel
          </button>
        </div>
      )
    case 'choose-site':
      return (
        <div className="jira-note">
          <p className="muted">Which Jira site should Loom use?</p>
          {jira.sites.map((site) => (
            <button key={site.id} className="site" onClick={() => void selectJiraSite(site.id)}>
              <span>{site.name}</span>
              <span className="muted">{new URL(site.url).host}</span>
            </button>
          ))}
        </div>
      )
    case 'connected':
      if (cards.status === 'idle' || cards.status === 'loading') return <p className="jira-note muted">Loading cards…</p>
      if (cards.status === 'error') return <p className="jira-note error-text">{cards.message}</p>
      if (cards.cards.length === 0) return <p className="jira-note muted">Nothing to do or in progress.</p>
      return (
        <>
          <CardGroup title="In progress" cards={cards.cards.filter((card) => card.stage === 'in-progress')} />
          <CardGroup title="To do" cards={cards.cards.filter((card) => card.stage === 'todo')} />
        </>
      )
  }
}

/** One list of cards under a small heading; left out when it has none. */
function CardGroup({ title, cards }: { title: string; cards: JiraCard[] }) {
  if (cards.length === 0) return null
  return (
    <div className="card-group">
      <div className="card-group-title">
        {title} <span className="muted">{cards.length}</span>
      </div>
      <ul className="card-list">
        {cards.map((card) => (
          <CardRow key={card.key} card={card} />
        ))}
      </ul>
    </div>
  )
}

/** A Jira status as a small label in its own colour, so statuses are easy to tell apart. */
function StatusPill({ status }: { status: string }) {
  if (!status) return null
  return (
    <span className="status-pill" style={{ '--pill': statusColor(status) } as CSSProperties}>
      {status}
    </span>
  )
}

function CardRow({ card }: { card: JiraCard }) {
  const startFromCard = useLoom((s) => s.startFromCard)
  const startWorking = useLoom((s) => s.startWorking)
  const starting = useLoom((s) => Boolean(s.startingCards[card.key]))
  const error = useLoom((s) => s.cardErrors[card.key])
  const hasProjects = useLoom((s) => s.projects.length > 0)
  return (
    <>
      <li className="card">
        <a className="card-open" href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`}>
          <span className="card-key">{card.key}</span>
          <span className="card-summary">{card.summary}</span>
          <span className="card-status">
            <StatusPill status={card.status} />
          </span>
        </a>
        {card.stage === 'todo' && (
          <button
            className={`primary small card-start${starting ? ' starting' : ''}`}
            onClick={() => void startWorking(card)}
            disabled={!hasProjects || starting}
            title={hasProjects ? `Start a job on its own branch and move ${card.key} to In Progress` : 'Add a project first'}
          >
            {starting ? 'Starting…' : 'Start working'}
          </button>
        )}
        <button
          className="icon-button card-new reveal"
          onClick={() => startFromCard(card)}
          disabled={!hasProjects}
          title={hasProjects ? `New job for ${card.key} (choose the repo, branch and prompt)` : 'Add a project first'}
          aria-label={`New job for ${card.key}`}
        >
          <PlusIcon />
        </button>
      </li>
      {error && <li className="card-error error-text">{error}</li>}
    </>
  )
}
