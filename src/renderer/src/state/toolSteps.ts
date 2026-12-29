import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import type { AgentCards, AgentRun } from './agents'

export type ToolUse = Extract<TranscriptItem, { kind: 'tool-use' }>
export type ToolResult = Extract<TranscriptItem, { kind: 'tool-result' }>

/** What a conversation shows, in order. `at` and `last`: where its first and last entry are in the transcript. */
export type ConversationRow =
  | { kind: 'item'; at: number; last: number; seq: number; item: TranscriptItem }
  | { kind: 'agents'; at: number; last: number; seq: number; runs: AgentRun[] }
  /** Tool calls with nothing said between them. */
  | { kind: 'steps'; at: number; last: number; seq: number; uses: ToolUse[] }

/** `asked`: calls that wait for your answer, whose approval shows them instead. */
export function conversationRows(
  entries: TranscriptEntry[],
  { cards, hidden }: AgentCards,
  asked: ReadonlySet<string>,
): ConversationRow[] {
  const rows: ConversationRow[] = []
  entries.forEach(({ seq, item }, at) => {
    const runs = cards.get(seq)
    if (runs) return rows.push({ kind: 'agents', at, last: at, seq, runs })
    if (hidden.has(seq) || item.kind === 'tool-result') return
    if (item.kind !== 'tool-use') return rows.push({ kind: 'item', at, last: at, seq, item })
    if (asked.has(item.id)) return
    const before = rows.at(-1)
    if (before?.kind !== 'steps') return rows.push({ kind: 'steps', at, last: at, seq, uses: [item] })
    before.uses.push(item)
    before.last = at
  })
  return rows
}

/** `stopped`: cut off before it had a result. */
export type StepState = 'running' | 'done' | 'failed' | 'denied' | 'stopped'

export interface Step {
  use: ToolUse
  result: ToolResult | undefined
  state: StepState
}

/** The start of what Claude is told when you press Deny (`PermissionBroker`). */
const DENIED = 'The user denied this action'

export function toStep(use: ToolUse, result: ToolResult | undefined, running: boolean): Step {
  if (!result) return { use, result, state: running ? 'running' : 'stopped' }
  if (!result.isError) return { use, result, state: 'done' }
  return { use, result, state: result.text.includes(DENIED) ? 'denied' : 'failed' }
}

export type StepPiece = { kind: 'step'; step: Step } | { kind: 'group'; steps: Step[] }

/**
 * Folds finished steps next to each other into one line; what runs, failed or was stopped keeps its own. `kept`: steps
 * you opened, which stay where they are when they finish.
 */
export function stepPieces(steps: Step[], kept: ReadonlySet<string>): StepPiece[] {
  const pieces: StepPiece[] = []
  let run: Step[] = []
  const flush = () => {
    if (run.length === 1) pieces.push({ kind: 'step', step: run[0]! })
    else if (run.length > 1) pieces.push({ kind: 'group', steps: run })
    run = []
  }
  for (const step of steps) {
    if (step.state === 'done' && !kept.has(step.use.id)) {
      run.push(step)
      continue
    }
    flush()
    pieces.push({ kind: 'step', step })
  }
  flush()
  return pieces
}

type Kind = 'read' | 'search' | 'edit' | 'write' | 'command' | 'fetch' | 'web' | 'plan' | 'other'

const KINDS: Record<string, Kind> = {
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'write',
  Bash: 'command',
  PowerShell: 'command',
  WebFetch: 'fetch',
  WebSearch: 'web',
  TodoWrite: 'plan',
  TaskCreate: 'plan',
  TaskUpdate: 'plan',
}

const PHRASES: Record<Kind, (count: number) => string> = {
  read: (n) => `read ${files(n)}`,
  search: (n) => (n === 1 ? 'searched once' : `searched ${n} times`),
  edit: (n) => `edited ${files(n)}`,
  write: (n) => `wrote ${files(n)}`,
  command: (n) => `ran ${n} ${n === 1 ? 'command' : 'commands'}`,
  fetch: (n) => `fetched ${n} ${n === 1 ? 'page' : 'pages'}`,
  web: (n) => (n === 1 ? 'searched the web' : `searched the web ${n} times`),
  plan: () => 'updated the plan',
  other: (n) => `used ${n} other ${n === 1 ? 'tool' : 'tools'}`,
}

/** "Read 3 files, edited 2 files, ran 1 command", in the order they were first done. A file counts once per kind. */
export function stepsSummary(steps: Step[]): string {
  const groups = new Map<Kind, Set<string>>()
  for (const { use } of steps) {
    const kind = KINDS[use.name] ?? 'other'
    const path = (use.input as { file_path?: unknown; notebook_path?: unknown } | null)?.file_path
    const thing = typeof path === 'string' && (kind === 'read' || kind === 'edit' || kind === 'write') ? path : use.id
    groups.set(kind, (groups.get(kind) ?? new Set()).add(thing))
  }
  const only = groups.size === 1 && groups.has('other')
  const text = only
    ? `used ${steps.length} tools`
    : [...groups].map(([kind, things]) => PHRASES[kind](things.size)).join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function files(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`
}
