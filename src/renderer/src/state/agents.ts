import { isAgentCall, startsInBackground } from '@shared/agentTools'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'

type AgentEnd = Extract<TranscriptItem, { kind: 'agent-end' }>
type ToolResult = Extract<TranscriptItem, { kind: 'tool-result' }>

/** `unknown`: no end recorded and not running, e.g. a turn cut off before Loom heard back. */
export type AgentState = 'running' | 'done' | 'failed' | 'stopped' | 'unknown'

/** One subagent: the Agent call that started it, the steps it took and how it ended. */
export interface AgentRun {
  id: string
  type: string
  description: string
  steps: { name: string; summary: string }[]
  state: AgentState
  toolUses: number
  durationMs: number | null
  /** The subagent's report, for a call that waited for it. */
  report: string | null
}

/** Subagents of a conversation, one card per turn: `cards` by the seq of the turn's first Agent call. */
export interface AgentCards {
  cards: Map<number, AgentRun[]>
  /** Entries the cards draw instead: the other Agent calls, their steps and end notices. */
  hidden: Set<number>
}

export function agentCards(entries: TranscriptEntry[], running: ReadonlySet<string>): AgentCards {
  const ends = new Map<string, AgentEnd>()
  const results = new Map<string, ToolResult>()
  const steps = new Map<string, AgentRun['steps']>()
  for (const { item } of entries) {
    if (item.kind === 'agent-end') ends.set(item.parentId, item)
    else if (item.kind === 'tool-result') results.set(item.toolUseId, item)
    else if (item.kind === 'agent-step') {
      const list = steps.get(item.parentId) ?? []
      list.push({ name: item.name, summary: item.summary })
      steps.set(item.parentId, list)
    }
  }

  const cards = new Map<number, AgentRun[]>()
  const hidden = new Set<number>()
  let head: number | null = null
  for (const { seq, item } of entries) {
    if (item.kind === 'user') head = null
    if (item.kind === 'agent-step' || item.kind === 'agent-end') hidden.add(seq)
    if (!isAgentCall(item)) continue
    if (head === null) {
      head = seq
      cards.set(seq, [])
    } else {
      hidden.add(seq)
    }
    const input = (item.input ?? {}) as { description?: unknown; subagent_type?: unknown }
    const background = startsInBackground(item.input)
    const end = ends.get(item.id)
    // A background call's result only says it started.
    const result = background ? undefined : results.get(item.id)
    const taken = steps.get(item.id) ?? []
    cards.get(head)!.push({
      id: item.id,
      type: typeof input.subagent_type === 'string' ? input.subagent_type : 'general-purpose',
      description: typeof input.description === 'string' ? input.description : '',
      steps: taken,
      state: agentState(running.has(item.id), end, result),
      toolUses: end?.toolUses ?? taken.length,
      durationMs: end?.durationMs ?? null,
      report: result?.text ?? null,
    })
  }
  return { cards, hidden }
}

function agentState(running: boolean, end?: AgentEnd, result?: ToolResult): AgentState {
  if (running) return 'running'
  if (end) return end.status === 'completed' ? 'done' : end.status
  if (result) return result.isError ? 'failed' : 'done'
  return 'unknown'
}

/** "1 agent", "3 agents"; empty for none. */
export function agentsLabel(count: number): string {
  if (count <= 0) return ''
  return count === 1 ? '1 agent' : `${count} agents`
}

/** Joins a status line and the agent count: "Working · 3 agents". */
export function withAgents(line: string, count: number): string {
  const agents = agentsLabel(count)
  return agents ? (line ? `${line} · ${agents}` : agents) : line
}

export const CREW_MAX = 4

/** How many figures to draw for `count` subagents, and how many more there are beyond them. */
export function crewFigures(count: number, max = CREW_MAX): { figures: number; more: number } {
  const figures = Math.max(0, Math.min(count, max))
  return { figures, more: Math.max(0, count - figures) }
}

/** The card's headline: "3 agents running", or "3 agents" once none are. */
export function cardTitle(runs: AgentRun[]): string {
  const running = runs.filter((run) => run.state === 'running').length
  return running > 0 ? `${agentsLabel(running)} running` : agentsLabel(runs.length)
}
