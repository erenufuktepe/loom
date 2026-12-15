import type { JiraCard } from '@shared/models'

export interface BoardColumn {
  status: string
  stage: JiraCard['stage']
  cards: JiraCard[]
}

const STAGE_ORDER: JiraCard['stage'][] = ['todo', 'in-progress', 'done']

/**
 * One column per status your cards are in, To do statuses first, then In progress, then Done; within a stage, in
 * the order the statuses first appear. Cards keep their order (most recently updated first).
 */
export function boardColumns(cards: JiraCard[]): BoardColumn[] {
  const columns = new Map<string, BoardColumn>()
  for (const card of cards) {
    const column = columns.get(card.status) ?? { status: card.status, stage: card.stage, cards: [] }
    column.cards.push(card)
    columns.set(card.status, column)
  }
  return STAGE_ORDER.flatMap((stage) => [...columns.values()].filter((column) => column.stage === stage))
}

export type DropAction = 'none' | 'start' | 'move'

/**
 * What dropping `card` on `column` does: nothing in its own column; Start working (job, then the move to In
 * progress) when a To do card without a job goes to an In progress column; otherwise the move to that status.
 */
export function dropAction(card: JiraCard, column: BoardColumn, hasJob: boolean): DropAction {
  if (card.status === column.status) return 'none'
  if (card.stage === 'todo' && column.stage === 'in-progress' && !hasJob) return 'start'
  return 'move'
}

/** The cards with `key` shown in `column` already, while Jira makes the move. */
export function withCardIn(cards: JiraCard[], key: string, column: Pick<BoardColumn, 'status' | 'stage'>): JiraCard[] {
  return cards.map((card) => (card.key === key ? { ...card, status: column.status, stage: column.stage } : card))
}
