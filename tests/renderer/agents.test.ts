import { describe, expect, it } from 'vitest'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { agentCards, agentsLabel, cardTitle, crewFigures, withAgents } from '../../src/renderer/src/state/agents'

const entries = (...items: TranscriptItem[]): TranscriptEntry[] => items.map((item, i) => ({ seq: i + 1, item }))
const agent = (id: string, input: object = {}): TranscriptItem => ({
  kind: 'tool-use',
  id,
  name: 'Agent',
  input: { description: `Task ${id}`, subagent_type: 'Explore', ...input },
})
const result = (toolUseId: string, isError = false): TranscriptItem => ({ kind: 'tool-result', toolUseId, text: 'report', isError })
const step = (parentId: string, name: string): TranscriptItem => ({ kind: 'agent-step', parentId, name, summary: 'x' })
const none = new Set<string>()

describe('agentCards', () => {
  it("puts a turn's subagents on one card at the first call, and hides the rest", () => {
    const list = entries(
      { kind: 'user', text: 'go' },
      agent('a'),
      step('a', 'Read'),
      agent('b'),
      step('b', 'Grep'),
      step('a', 'Grep'),
      result('a'),
      { kind: 'agent-end', parentId: 'b', status: 'failed', toolUses: 9, durationMs: 4000 },
    )
    const { cards, hidden } = agentCards(list, none)
    expect([...cards.keys()]).toEqual([2])
    expect([...hidden]).toEqual([3, 4, 5, 6, 8])
    expect(cards.get(2)).toEqual([
      {
        id: 'a',
        type: 'Explore',
        description: 'Task a',
        steps: [
          { name: 'Read', summary: 'x' },
          { name: 'Grep', summary: 'x' },
        ],
        state: 'done',
        toolUses: 2,
        durationMs: null,
        report: 'report',
      },
      {
        id: 'b',
        type: 'Explore',
        description: 'Task b',
        steps: [{ name: 'Grep', summary: 'x' }],
        state: 'failed',
        toolUses: 9,
        durationMs: 4000,
        report: null,
      },
    ])
  })

  it('starts a new card each turn', () => {
    const list = entries(agent('a'), result('a'), { kind: 'user', text: 'more' }, agent('b'))
    expect([...agentCards(list, none).cards.keys()]).toEqual([1, 4])
  })

  it('reads the state from running first, then the end notice, then the result', () => {
    const list = entries(agent('a'), agent('b'), result('b', true), agent('c'), agent('d'))
    const runs = agentCards(list, new Set(['a', 'd'])).cards.get(1)!
    expect(runs.map((run) => run.state)).toEqual(['running', 'failed', 'unknown', 'running'])
  })

  it("ignores a background call's result, which only says it started", () => {
    const list = entries(agent('a', { run_in_background: true }), result('a'))
    expect(agentCards(list, none).cards.get(1)![0]).toMatchObject({ state: 'unknown', report: null })
  })

  it('accepts the older Task name and fills in missing fields', () => {
    const list = entries({ kind: 'tool-use', id: 't', name: 'Task', input: {} })
    expect(agentCards(list, none).cards.get(1)![0]).toMatchObject({ type: 'general-purpose', description: '' })
  })

  it('leaves other tool calls alone', () => {
    const list = entries({ kind: 'tool-use', id: 'r', name: 'Read', input: {} })
    expect(agentCards(list, none)).toEqual({ cards: new Map(), hidden: new Set() })
  })
})

describe('agent wording', () => {
  it('counts agents', () => {
    expect(agentsLabel(0)).toBe('')
    expect(agentsLabel(1)).toBe('1 agent')
    expect(agentsLabel(3)).toBe('3 agents')
  })

  it('adds the count to a status line only when there are some', () => {
    expect(withAgents('Working', 3)).toBe('Working · 3 agents')
    expect(withAgents('Working', 0)).toBe('Working')
    expect(withAgents('', 2)).toBe('2 agents')
  })

  it('shows up to four figures, then how many more', () => {
    expect(crewFigures(0)).toEqual({ figures: 0, more: 0 })
    expect(crewFigures(3)).toEqual({ figures: 3, more: 0 })
    expect(crewFigures(6)).toEqual({ figures: 4, more: 2 })
  })

  it('titles the card by the running ones while any run', () => {
    const list = entries(agent('a'), agent('b'), agent('c'))
    expect(cardTitle(agentCards(list, new Set(['a', 'b'])).cards.get(1)!)).toBe('2 agents running')
    expect(cardTitle(agentCards(list, none).cards.get(1)!)).toBe('3 agents')
  })
})
