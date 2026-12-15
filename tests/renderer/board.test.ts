import { describe, expect, it } from 'vitest'
import type { JiraCard } from '@shared/models'
import { boardColumns, dropAction, withCardIn } from '../../src/renderer/src/state/board'

const card = (key: string, status: string, stage: JiraCard['stage']) => ({ key, status, stage }) as JiraCard

describe('boardColumns', () => {
  it('makes a column per status, To do first, then In progress, then Done, keeping card order', () => {
    const cards = [
      card('A-1', 'In Review', 'in-progress'),
      card('A-2', 'Done', 'done'),
      card('A-3', 'Backlog', 'todo'),
      card('A-4', 'In Progress', 'in-progress'),
      card('A-5', 'In Review', 'in-progress'),
    ]
    const columns = boardColumns(cards)
    expect(columns.map((column) => column.status)).toEqual(['Backlog', 'In Review', 'In Progress', 'Done'])
    expect(columns[1]!.cards.map((c) => c.key)).toEqual(['A-1', 'A-5'])
  })

  it('has no columns without cards', () => {
    expect(boardColumns([])).toEqual([])
  })
})

describe('dropAction', () => {
  const todo = card('A-1', 'To Do', 'todo')
  const doing = { status: 'In Progress', stage: 'in-progress' as const, cards: [] }
  const done = { status: 'Done', stage: 'done' as const, cards: [] }

  it('starts working when a To do card without a job goes to In progress', () => {
    expect(dropAction(todo, doing, false)).toBe('start')
  })

  it('only moves the card when it already has a job, or goes anywhere else', () => {
    expect(dropAction(todo, doing, true)).toBe('move')
    expect(dropAction(todo, done, false)).toBe('move')
    expect(dropAction(card('A-2', 'In Progress', 'in-progress'), done, true)).toBe('move')
  })

  it('does nothing in its own column', () => {
    expect(dropAction(todo, { status: 'To Do', stage: 'todo', cards: [] }, false)).toBe('none')
  })
})

describe('withCardIn', () => {
  it('shows one card in its new column', () => {
    const cards = [card('A-1', 'To Do', 'todo'), card('A-2', 'To Do', 'todo')]
    expect(withCardIn(cards, 'A-1', { status: 'Done', stage: 'done' })).toEqual([
      card('A-1', 'Done', 'done'),
      card('A-2', 'To Do', 'todo'),
    ])
  })
})
