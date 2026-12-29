import type { JiraCard } from '@shared/models'

export interface BoardColumn {
  /** The column's heading: a merged name (`COLUMNS`) or the status itself. */
  name: string
  stage: JiraCard['stage']
  /** The Jira statuses whose cards it shows, most cards first. */
  statuses: string[]
  /** Where a card dropped on it goes: the status most of its cards are in. */
  status: string
  cards: JiraCard[]
}

export interface BoardGroup {
  stage: JiraCard['stage']
  label: string
  count: number
  columns: BoardColumn[]
}

/** A status your cards have been in since Loom started; its column stays when its last card leaves. */
export type SeenStatus = Pick<JiraCard, 'status' | 'stage'>

const STAGES: { stage: JiraCard['stage']; label: string }[] = [
  { stage: 'todo', label: 'To do' },
  { stage: 'in-progress', label: 'In progress' },
  { stage: 'done', label: 'Done' },
]

/**
 * The board's columns per stage, in workflow order, each taking the statuses whose (lower-case) name matches: Jira
 * doesn't give us the workflow's order, and teams name statuses differently, so statuses that mean the same go in
 * one column. A status that matches none gets its own column after these, in the order it first appears.
 */
const COLUMNS: Record<JiraCard['stage'], { name: string; match: RegExp }[]> = {
  todo: [
    { name: 'Backlog', match: /^backlog$/ },
    { name: 'Ready', match: /^(open|new|reopened|to ?do|selected for development|ready( for development)?)$/ },
  ],
  'in-progress': [
    { name: 'In Progress', match: /^(in progress|in development|doing)$/ },
    { name: 'Blocked', match: /^(blocked|on hold)$/ },
    { name: 'Review', match: /review/ },
    { name: 'Testing', match: /test|\bqa\b|\buat\b/ },
    { name: 'Staging', match: /stag(ing|ed)/ },
    { name: 'Ready for release', match: /^(ready for release|ready to (deploy|release))$/ },
  ],
  done: [
    { name: 'Done', match: /^(done|resolved|closed|released|completed?)$/ },
    { name: "Won't do", match: /^(won'?t (do|fix)|cancell?ed|rejected|duplicate)$/ },
  ],
}

const PRIORITY_ORDER = [
  'blocker',
  'highest',
  'critical',
  'high',
  'major',
  'medium',
  'low',
  'minor',
  'lowest',
  'trivial',
]

/** The merged column a status goes in, with its place in the stage; null when it matches none. */
function columnFor(status: string, stage: JiraCard['stage']): { name: string; rank: number } | null {
  const name = status.trim().toLowerCase()
  const rank = COLUMNS[stage].findIndex((column) => column.match.test(name))
  return rank === -1 ? null : { name: COLUMNS[stage][rank]!.name, rank }
}

/** Highest first; a card without a known priority goes with Medium. */
function priorityRank(card: JiraCard): number {
  const rank = PRIORITY_ORDER.indexOf((card.priority ?? '').trim().toLowerCase())
  return rank === -1 ? PRIORITY_ORDER.indexOf('medium') : rank
}

function updatedAt(card: JiraCard): number {
  const time = card.updated ? Date.parse(card.updated) : NaN
  return Number.isNaN(time) ? 0 : time
}

/** Open cards: highest priority first, then most recently updated. Done cards: most recently updated first. */
function compareCards(a: JiraCard, b: JiraCard): number {
  if (a.stage !== 'done') {
    const byPriority = priorityRank(a) - priorityRank(b)
    if (byPriority !== 0) return byPriority
  }
  return updatedAt(b) - updatedAt(a) || a.key.localeCompare(b.key, undefined, { numeric: true })
}

/**
 * The board's columns: To do first, then In progress, then Done; within a stage the merged columns of `COLUMNS` in
 * their order, then a column per other status in the order it first appears. Cards by `compareCards`. A
 * `seen` status without cards keeps its column, so a card can still be moved there.
 */
export function boardColumns(cards: JiraCard[], seen: SeenStatus[] = []): BoardColumn[] {
  const columns = new Map<string, BoardColumn & { rank: number; counts: Map<string, number> }>()
  const columnOf = (card: SeenStatus) => {
    const merged = columnFor(card.status, card.stage)
    const name = merged?.name ?? card.status
    const id = `${card.stage}\u0000${name}`
    const column = columns.get(id) ?? {
      name,
      stage: card.stage,
      statuses: [],
      status: card.status,
      cards: [],
      rank: merged?.rank ?? Number.MAX_SAFE_INTEGER,
      counts: new Map<string, number>(),
    }
    columns.set(id, column)
    return column
  }
  for (const card of cards) {
    const column = columnOf(card)
    column.cards.push(card)
    column.counts.set(card.status, (column.counts.get(card.status) ?? 0) + 1)
  }
  for (const status of seen) {
    const { counts } = columnOf(status)
    if (!counts.has(status.status)) counts.set(status.status, 0)
  }
  return STAGES.flatMap(({ stage }) =>
    [...columns.values()]
      .filter((column) => column.stage === stage)
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank: _rank, counts, ...column }) => {
        // Map keeps first-appearance order, and the sort is stable, so ties stay in that order.
        const statuses = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)
        return { ...column, statuses, status: statuses[0]!, cards: column.cards.sort(compareCards) }
      }),
  )
}

/** The columns under a heading per stage (To do, In progress, Done), leaving out stages without columns. */
export function boardGroups(columns: BoardColumn[]): BoardGroup[] {
  return STAGES.flatMap(({ stage, label }) => {
    const own = columns.filter((column) => column.stage === stage)
    const count = own.reduce((sum, column) => sum + column.cards.length, 0)
    return own.length > 0 ? [{ stage, label, count, columns: own }] : []
  })
}

export type DropAction = 'none' | 'start' | 'move'

/**
 * What dropping `card` on `column` does: nothing in its own column (merged ones included); Start working (job, then
 * the move to In progress) when a To do card without a job goes to an In progress column; otherwise the move to the
 * column's `status`.
 */
export function dropAction(card: JiraCard, column: BoardColumn, hasJob: boolean): DropAction {
  if (column.statuses.includes(card.status)) return 'none'
  if (card.stage === 'todo' && column.stage === 'in-progress' && !hasJob) return 'start'
  return 'move'
}

/** `seen` with the statuses of `cards` added. */
export function seenStatuses(seen: SeenStatus[], cards: JiraCard[]): SeenStatus[] {
  const id = ({ status, stage }: SeenStatus) => `${stage}\u0000${status}`
  const all = new Map(seen.map((status) => [id(status), status]))
  for (const { status, stage } of cards) all.set(id({ status, stage }), { status, stage })
  return [...all.values()]
}

/** The mark for a card's type: the common Jira types by name, anything else is plain work. */
export function typeMark(type: string | null): 'bug' | 'story' | 'epic' | 'subtask' | 'task' {
  const name = (type ?? '').toLowerCase()
  if (/bug|defect|incident/.test(name)) return 'bug'
  if (/story|feature|improvement/.test(name)) return 'story'
  if (/epic|initiative/.test(name)) return 'epic'
  if (/sub-?\s?task/.test(name)) return 'subtask'
  return 'task'
}

/** How a priority is drawn: two chevrons up, one up, level, one down; null without a priority Loom knows. */
export function priorityMark(priority: string | null): 'highest' | 'high' | 'medium' | 'low' | null {
  const rank = PRIORITY_ORDER.indexOf((priority ?? '').trim().toLowerCase())
  if (rank === -1) return null
  return rank < 3 ? 'highest' : rank < 5 ? 'high' : rank === 5 ? 'medium' : 'low'
}

/** The cards with `key` shown in `column` already, while Jira makes the move. */
export function withCardIn(cards: JiraCard[], key: string, column: Pick<BoardColumn, 'status' | 'stage'>): JiraCard[] {
  return cards.map((card) => (card.key === key ? { ...card, status: column.status, stage: column.stage } : card))
}
