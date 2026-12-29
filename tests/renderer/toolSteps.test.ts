import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '@shared/models'
import { agentCards } from '../../src/renderer/src/state/agents'
import { conversationRows, stepPieces, stepsSummary, toStep, type Step, type ToolUse } from '../../src/renderer/src/state/toolSteps'

const use = (id: string, name = 'Read', input: unknown = { file_path: id }): ToolUse => ({ kind: 'tool-use', id, name, input })
const result = (id: string, isError = false, text = '') => ({ kind: 'tool-result', toolUseId: id, text, isError }) as const
const done = (id: string, name?: string, input?: unknown): Step => toStep(use(id, name, input), result(id), false)

const rowsOf = (items: TranscriptItem[], asked: string[] = []) => {
  const entries = items.map((item, index) => ({ seq: index + 1, item }))
  return conversationRows(entries, agentCards(entries, new Set()), new Set(asked)).map((row) =>
    row.kind === 'steps' ? row.uses.map((step) => step.id).join('+') : row.kind === 'item' ? row.item.kind : row.kind,
  )
}

describe('conversationRows', () => {
  it('puts tool calls with nothing said between them in one row', () => {
    const items: TranscriptItem[] = [
      { kind: 'user', text: 'hi' },
      use('a'),
      result('a'),
      use('b'),
      { kind: 'assistant', text: 'So' },
      use('c'),
    ]
    expect(rowsOf(items)).toEqual(['user', 'a+b', 'assistant', 'c'])
  })

  it('leaves out calls their approval shows, and draws subagents as their card', () => {
    expect(rowsOf([use('a'), use('b'), use('agent', 'Agent', {}), use('c')], ['b'])).toEqual(['a', 'agents', 'c'])
  })
})

describe('toStep', () => {
  it('tells failed, denied and cut-off calls apart', () => {
    expect(toStep(use('a'), undefined, true).state).toBe('running')
    expect(toStep(use('a'), undefined, false).state).toBe('stopped')
    expect(toStep(use('a'), result('a', true, 'exit 1'), false).state).toBe('failed')
    expect(toStep(use('a'), result('a', true, 'The user denied this action.'), false).state).toBe('denied')
  })
})

describe('stepPieces', () => {
  const shape = (steps: Step[], kept: string[] = []) =>
    stepPieces(steps, new Set(kept)).map((piece) => (piece.kind === 'group' ? piece.steps.map((s) => s.use.id) : piece.step.use.id))

  it('folds finished steps, and keeps failed and running ones in their place', () => {
    const failed = toStep(use('x'), result('x', true), false)
    const running = toStep(use('y'), undefined, true)
    expect(shape([done('a'), done('b'), failed, done('c'), done('d'), done('e'), running])).toEqual([['a', 'b'], 'x', ['c', 'd', 'e'], 'y'])
  })

  it('leaves a single step, and one you opened, as they are', () => {
    expect(shape([done('a')])).toEqual(['a'])
    expect(shape([done('a'), done('b'), done('c')], ['c'])).toEqual([['a', 'b'], 'c'])
  })
})

describe('stepsSummary', () => {
  it('counts what was done, a file once', () => {
    const steps = [done('a'), done('a2', 'Read', { file_path: 'a' }), done('b'), done('c', 'Edit'), done('d', 'Bash', { command: 'ls' })]
    expect(stepsSummary(steps)).toBe('Read 2 files, edited 1 file, ran 1 command')
  })

  it('counts tools it has no words for', () => {
    expect(stepsSummary([done('a', 'mcp__x__y', {}), done('b', 'mcp__x__z', {})])).toBe('Used 2 tools')
    expect(stepsSummary([done('a', 'Grep', {}), done('b', 'mcp__x__z', {})])).toBe('Searched once, used 1 other tool')
  })
})
