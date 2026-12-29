import { useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import type { JiraCard } from '@shared/models'
import { boardColumns, boardGroups, dropAction, type BoardColumn } from '../state/board'
import { jobForCard } from '../state/home'
import { jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { PriorityMark, StageMark, TypeMark } from './CardMarks'
import { Elapsed } from './Elapsed'
import { MoreIcon, RefreshIcon } from './Icons'
import { Menu, MenuHeading, MenuItem } from './Menu'
import { EmptyState, PageHead } from './Page'
import { StatusDot } from './StatusDot'

const DRAG_TYPE = 'application/x-loom-card'

/** Your Jira cards in a column per status, each with its Loom job; drag a card, or use its menu, to move it. */
export function BoardView() {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const busy = useLoom((s) => s.jiraBusy)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)

  if (jira?.state !== 'connected') {
    return (
      <section className="board">
        <PageHead title="Board" />
        <SignIn />
      </section>
    )
  }

  let body: ReactNode
  if (cards.status === 'error') {
    body = (
      <EmptyState
        title="Couldn’t load your cards"
        action={
          <button onClick={() => void loadJiraCards(true)} disabled={busy}>
            Try again
          </button>
        }
      >
        <span className="board-problem">{cards.message}</span>
      </EmptyState>
    )
  } else if (cards.status !== 'ready') {
    body = <LoadingBoard />
  } else if (cards.cards.length === 0) {
    body = (
      <EmptyState
        title="No cards assigned to you"
        action={
          <a href={jira.site.url} target="_blank" rel="noreferrer">
            Open Jira
          </a>
        }
      >
        Your open cards show here, with the ones done in the last two weeks.
      </EmptyState>
    )
  } else {
    body = <Columns cards={cards.cards} />
  }
  return (
    <section className="board">
      <PageHead title="Board" note={cards.status === 'ready' && cards.cards.length > 0 && <StageCounts cards={cards.cards} />}>
        <button
          className="icon-button"
          onClick={() => void loadJiraCards(true)}
          disabled={busy}
          title="Refresh the cards"
          aria-label="Refresh the cards"
        >
          <span className={busy ? 'spin' : undefined}>
            <RefreshIcon />
          </span>
        </button>
      </PageHead>
      {body}
    </section>
  )
}

/** How many cards per stage; the marks are the ones on the columns. */
function StageCounts({ cards }: { cards: JiraCard[] }) {
  const count = (stage: JiraCard['stage']) => cards.filter((card) => card.stage === stage).length
  return (
    <span className="board-stages">
      <span>
        <StageMark stage="todo" />
        {count('todo')} to do
      </span>
      <span>
        <StageMark stage="in-progress" />
        {count('in-progress')} in progress
      </span>
      <span title="In the last two weeks">
        <StageMark stage="done" />
        {count('done')} done
      </span>
    </span>
  )
}

function SignIn() {
  const jira = useLoom((s) => s.jira)
  const connectJira = useLoom((s) => s.connectJira)
  const cancelJira = useLoom((s) => s.cancelJira)
  const selectJiraSite = useLoom((s) => s.selectJiraSite)
  if (!jira) return <LoadingBoard />
  if (jira.state === 'connecting') {
    return (
      <EmptyState title="Finish signing in in your browser" action={<button onClick={() => void cancelJira()}>Cancel</button>}>
        Atlassian asks whether Loom may see your cards.
      </EmptyState>
    )
  }
  if (jira.state === 'choose-site') {
    return (
      <EmptyState
        title="Which Jira site should Loom use?"
        action={
          <span className="board-sites">
            {jira.sites.map((site) => (
              <button key={site.id} onClick={() => void selectJiraSite(site.id)} title={site.url}>
                {site.name}
              </button>
            ))}
          </span>
        }
      />
    )
  }
  return (
    <EmptyState
      title="Connect Jira to see your cards"
      action={
        <button className="primary" onClick={() => void connectJira()}>
          Connect Jira
        </button>
      }
    >
      Move your cards and start jobs from them here.
      {jira.state === 'disconnected' && jira.message && <span className="board-problem error-text">{jira.message}</span>}
    </EmptyState>
  )
}

function LoadingBoard() {
  return (
    <div className="board-loading" role="status" aria-label="Loading cards…">
      {[3, 2, 4, 1].map((count, column) => (
        <div key={column}>
          {Array.from({ length: count }, (_, at) => (
            <span key={at} />
          ))}
        </div>
      ))}
    </div>
  )
}

function Columns({ cards }: { cards: JiraCard[] }) {
  const seen = useLoom((s) => s.boardStatuses)
  const jobs = useLoom((s) => s.jobs)
  const [dragging, setDragging] = useState<JiraCard | null>(null)
  const columns = useMemo(() => boardColumns(cards, seen), [cards, seen])
  const groups = useMemo(() => boardGroups(columns), [columns])
  const focusRef = useRef<string | null>(null)
  const draggingHasJob = dragging !== null && jobForCard(Object.values(jobs), dragging.key) !== null

  return (
    <div className="board-columns">
      {groups.map((group) => (
        <div key={group.stage} className="board-group" role="group" aria-label={`${group.label}, ${cardCount(group.count)}`}>
          {group.columns.map((column) => (
            <Column
              key={column.name}
              column={column}
              columns={columns}
              dragging={dragging}
              onDrag={setDragging}
              drop={dragging ? dropAction(dragging, column, draggingHasJob) : 'none'}
              focusRef={focusRef}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function Column(props: {
  column: BoardColumn
  columns: BoardColumn[]
  dragging: JiraCard | null
  onDrag: (card: JiraCard | null) => void
  /** What dropping the dragged card here does. */
  drop: ReturnType<typeof dropAction>
  focusRef: RefObject<string | null>
}) {
  const { column, dragging, drop } = props
  const moveCard = useLoom((s) => s.moveCard)
  const [over, setOver] = useState(false)
  const accepts = drop !== 'none'
  const merged = column.statuses.length > 1 || column.status !== column.name
  const count = column.cards.length
  return (
    <section
      className={`board-column${count === 0 ? ' no-cards' : ''}${accepts ? ' accepts' : ''}${accepts && over ? ' over' : ''}`}
      aria-label={`${column.name}, ${cardCount(count)}`}
      onDragOver={(event) => {
        if (!accepts) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        if (dragging && accepts) void moveCard(dragging, column)
        props.onDrag(null)
      }}
    >
      <h2 title={merged ? `Jira statuses: ${column.statuses.join(', ')}` : undefined}>
        <StageMark stage={column.stage} />
        <span className="board-column-name">{column.name}</span>
        <span className="board-count">{count}</span>
      </h2>
      {accepts && over && (
        <p className="board-drop">{drop === 'start' ? 'Start a job' : `Move to ${column.status}`}</p>
      )}
      <div className="board-cards">
        {column.cards.map((card) => (
          <BoardCard
            key={card.key}
            card={card}
            columns={props.columns}
            showStatus={card.status.toLowerCase() !== column.name.toLowerCase()}
            dragged={dragging?.key === card.key}
            focusRef={props.focusRef}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, card.key)
              event.dataTransfer.effectAllowed = 'move'
              props.onDrag(card)
            }}
            onDragEnd={() => props.onDrag(null)}
          />
        ))}
      </div>
    </section>
  )
}

function BoardCard(props: {
  card: JiraCard
  columns: BoardColumn[]
  /** Its own status, where the column's name doesn't say it. */
  showStatus: boolean
  dragged: boolean
  /** The card that had the focus when its column changed. */
  focusRef: RefObject<string | null>
  onDragStart: (event: DragEvent) => void
  onDragEnd: () => void
}) {
  const { card, focusRef } = props
  const moving = useLoom((s) => Boolean(s.movingCards[card.key]))
  const starting = useLoom((s) => Boolean(s.startingCards[card.key]))
  const error = useLoom((s) => s.cardErrors[card.key])
  const busy = moving || starting

  // A move draws the card again in its new column: the focus goes along.
  const attach = (element: HTMLElement | null) => {
    if (element && focusRef.current === card.key) {
      focusRef.current = null
      // While Jira moves it a card has no menu; its link takes the focus.
      const target = element.querySelector<HTMLElement>('.board-menu') ?? element.querySelector('a')
      if (document.activeElement === document.body) target?.focus()
    }
    return () => {
      if (element?.contains(document.activeElement)) focusRef.current = card.key
    }
  }

  return (
    <article
      ref={attach}
      className={`board-card${busy ? ' busy' : ''}${props.dragged ? ' dragged' : ''}`}
      aria-label={`${card.key} ${card.summary}`}
      aria-busy={busy}
      draggable={!busy}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
    >
      <div className="board-card-top">
        <TypeMark type={card.type} />
        <a href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`} draggable={false}>
          {card.key}
        </a>
        <PriorityMark priority={card.priority} />
        <CardMenu card={card} columns={props.columns} disabled={busy} />
      </div>
      <p className="board-card-title" title={card.summary}>
        {card.summary}
      </p>
      {props.showStatus && !moving && <p className="board-status">{card.status}</p>}
      {busy && (
        <p className="board-busy" role="status">
          {moving ? `Moving to ${card.status}…` : 'Starting a job…'}
        </p>
      )}
      {error && (
        <p className="board-card-error error-text" role="alert">
          {error}
        </p>
      )}
      <CardJob card={card} />
    </article>
  )
}

function CardMenu({ card, columns, disabled }: { card: JiraCard; columns: BoardColumn[]; disabled: boolean }) {
  const hasJob = useLoom((s) => jobForCard(Object.values(s.jobs), card.key) !== null)
  const startWorking = useLoom((s) => s.startWorking)
  const startFromCard = useLoom((s) => s.startFromCard)
  const moveCard = useLoom((s) => s.moveCard)
  // Where a move would start a job, the menu says so once, as Start working.
  const targets = columns.filter((column) => dropAction(card, column, hasJob) === 'move')
  if (disabled) return null
  return (
    <Menu
      className="icon-button board-menu"
      label={`Actions for ${card.key}`}
      title="Move, or start a job"
      button={<MoreIcon size={16} />}
    >
      {card.stage === 'todo' && !hasJob && <MenuItem onPick={() => void startWorking(card)}>Start working</MenuItem>}
      {card.stage !== 'done' && !hasJob && <MenuItem onPick={() => startFromCard(card)}>Set up a job…</MenuItem>}
      {targets.length > 0 && <MenuHeading>Move to</MenuHeading>}
      {targets.map((column) => (
        <MenuItem key={`${column.stage}:${column.name}`} onPick={() => void moveCard(card, column)}>
          <StageMark stage={column.stage} />
          {column.status}
        </MenuItem>
      ))}
    </Menu>
  )
}

/** The card's Loom job and what it is doing now; opens it. */
function CardJob({ card }: { card: JiraCard }) {
  const jobs = useLoom((s) => s.jobs)
  const job = useMemo(() => jobForCard(Object.values(jobs), card.key), [jobs, card.key])
  const activity = useLoom((s) => (job ? s.activities[job.id] : undefined))
  const openJob = useLoom((s) => s.openJob)
  if (!job) return null
  const label = jobLabel(job, activity)
  return (
    <button className={`board-job status-${job.status}`} onClick={() => void openJob(job.id)} title={`Open the job: ${label.line || job.title}`}>
      <StatusDot status={job.status} title={label.line} />
      <span>{label.live || !label.short ? label.short || 'Open job' : `job ${label.short}`}</span>
      {job.status === 'running' && job.turnStartedAt !== null && (
        <span className="board-time">
          <Elapsed since={job.turnStartedAt} />
        </span>
      )}
    </button>
  )
}

function cardCount(count: number): string {
  return `${count} ${count === 1 ? 'card' : 'cards'}`
}
