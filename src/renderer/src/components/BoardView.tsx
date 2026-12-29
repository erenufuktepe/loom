import { useMemo, useState, type DragEvent } from 'react'
import type { JiraCard } from '@shared/models'
import { boardColumns, boardGroups, dropAction, type BoardColumn } from '../state/board'
import { jobForCard } from '../state/home'
import { jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { StatusDot } from './StatusDot'

const DRAG_TYPE = 'application/x-loom-card'

/** Your Jira cards in a column per status, each with its Loom job; drag a card to move it, click to work on it. */
export function BoardView() {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const jobs = useLoom((s) => s.jobs)
  const busy = useLoom((s) => s.jiraBusy)
  const connectJira = useLoom((s) => s.connectJira)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const moveCard = useLoom((s) => s.moveCard)
  const [dragging, setDragging] = useState<JiraCard | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const columns = useMemo(() => (cards.status === 'ready' ? boardColumns(cards.cards) : []), [cards])
  const groups = useMemo(() => boardGroups(columns), [columns])
  const hasJob = (card: JiraCard) => jobForCard(Object.values(jobs), card.key) !== null

  if (jira?.state !== 'connected') {
    return (
      <section className="board">
        <header className="board-head">
          <h2>Board</h2>
        </header>
        <div className="board-empty">
          <p>Connect Jira to see your cards here.</p>
          {jira?.state === 'disconnected' && <button onClick={() => void connectJira()}>Connect Jira</button>}
        </div>
      </section>
    )
  }

  const drop = (event: DragEvent, column: BoardColumn) => {
    event.preventDefault()
    setOver(null)
    if (dragging) void moveCard(dragging, column)
    setDragging(null)
  }

  return (
    <section className="board">
      <header className="board-head">
        <h2>Board</h2>
        <span className="muted">Your cards: open ones, and the ones done in the last two weeks</span>
        <button className="ghost" onClick={() => void loadJiraCards(true)} disabled={busy} title="Refresh the cards" aria-label="Refresh the cards">
          <span className={busy ? 'spin' : undefined}>↻</span>
        </button>
      </header>
      {cards.status === 'error' && <p className="board-empty error-text">{cards.message}</p>}
      {(cards.status === 'idle' || cards.status === 'loading') && <p className="board-empty muted">Loading cards…</p>}
      {cards.status === 'ready' && columns.length === 0 && (
        <p className="board-empty muted">No cards assigned to you.</p>
      )}
      <div className="board-columns">
        {groups.map((group) => (
          <div key={group.stage} className={`board-group stage-${group.stage}`}>
            <h3 className="board-group-head">
              {group.label}
              <span className="board-count">{group.count}</span>
            </h3>
            <div className="board-group-columns">
              {group.columns.map((column) => {
                const accepts = dragging !== null && dropAction(dragging, column, hasJob(dragging)) !== 'none'
                const id = `${column.stage}:${column.name}`
                const merged = column.statuses.length > 1 || column.status !== column.name
                const hint = `${column.statuses.join(', ')} · a card dropped here goes to ${column.status}`
                return (
                  <div
                    key={id}
                    className={`board-column stage-${column.stage}${accepts && over === id ? ' over' : ''}`}
                    title={merged ? hint : undefined}
                    onDragOver={(event) => {
                      if (!accepts) return
                      event.preventDefault()
                      setOver(id)
                    }}
                    onDragLeave={() => setOver((current) => (current === id ? null : current))}
                    onDrop={(event) => drop(event, column)}
                  >
                    <h4>
                      {column.name}
                      <span className="board-count">{column.cards.length}</span>
                    </h4>
                    <div className="board-cards">
                      {column.cards.map((card) => (
                        <BoardCard
                          key={card.key}
                          card={card}
                          showStatus={merged}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(DRAG_TYPE, card.key)
                            event.dataTransfer.effectAllowed = 'move'
                            setDragging(card)
                          }}
                          onDragEnd={() => {
                            setDragging(null)
                            setOver(null)
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function BoardCard(props: {
  card: JiraCard
  /** Its own status, for a column that merges several. */
  showStatus: boolean
  onDragStart: (event: DragEvent) => void
  onDragEnd: () => void
}) {
  const { card } = props
  const jobs = useLoom((s) => s.jobs)
  const job = useMemo(() => jobForCard(Object.values(jobs), card.key), [jobs, card.key])
  const activity = useLoom((s) => (job ? s.activities[job.id] : undefined))
  const moving = useLoom((s) => Boolean(s.movingCards[card.key] || s.startingCards[card.key]))
  const error = useLoom((s) => s.cardErrors[card.key])
  const openJob = useLoom((s) => s.openJob)
  const startFromCard = useLoom((s) => s.startFromCard)
  const label = job ? jobLabel(job, activity) : null

  return (
    <div
      className={`board-card${moving ? ' moving' : ''}`}
      draggable={!moving}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
    >
      <div className="board-card-top">
        <a href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`}>
          {card.key}
        </a>
        {card.type && <span className="muted">{card.type}</span>}
        {props.showStatus && <span className="board-status">{card.status}</span>}
        {card.priority && <span className="board-priority">{card.priority}</span>}
      </div>
      <p className="board-card-title">{card.summary}</p>
      {error && <p className="error-text">{error}</p>}
      {job && label ? (
        <button className="board-job" onClick={() => void openJob(job.id)} title={label.line}>
          <StatusDot status={job.status} />
          <span>{label.short}</span>
          <span className="board-job-open">Open job ›</span>
        </button>
      ) : (
        card.stage !== 'done' && (
          <button
            className="board-job ghost"
            onClick={() => startFromCard(card)}
            title="Choose the repo, branch and prompt"
          >
            Set up a job…
          </button>
        )
      )}
    </div>
  )
}
