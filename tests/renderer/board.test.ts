import { describe, expect, it } from 'vitest'
import type { JiraCard } from '@shared/models'
import {
  boardColumns,
  boardGroups,
  dropAction,
  priorityMark,
  seenStatuses,
  typeMark,
  withCardIn,
  type BoardColumn,
} from '../../src/renderer/src/state/board'

const card = (key: string, status: string, stage: JiraCard['stage']) => ({ key, status, stage }) as JiraCard

describe('boardColumns', () => {
  it('merges statuses that mean the same, To do first, then In progress, then Done, in workflow order', () => {
    const cards = [
      card('A-1', 'Staging', 'in-progress'),
      card('A-2', 'QA Testing', 'in-progress'),
      card('A-3', 'Selected for Development', 'todo'),
      card('A-4', 'Review', 'in-progress'),
      card('A-5', 'Done', 'done'),
      card('A-6', 'User Acceptance Testing', 'in-progress'),
      card('A-7', 'To Do', 'todo'),
      card('A-8', 'Blocked', 'in-progress'),
      card('A-9', 'Backlog', 'todo'),
      card('A-10', 'In Progress', 'in-progress'),
      card('A-11', 'QA Testing', 'in-progress'),
      card('A-12', 'Closed', 'done'),
    ]
    const columns = boardColumns(cards)
    expect(columns.map((column) => [column.name, column.statuses])).toEqual([
      ['Backlog', ['Backlog']],
      ['Ready', ['Selected for Development', 'To Do']],
      ['In Progress', ['In Progress']],
      ['Blocked', ['Blocked']],
      ['Review', ['Review']],
      ['Testing', ['QA Testing', 'User Acceptance Testing']],
      ['Staging', ['Staging']],
      ['Done', ['Done', 'Closed']],
    ])
    expect(columns[5]!.status).toBe('QA Testing')
  })

  it('gives other statuses their own column after the merged ones, in the order they first appear', () => {
    const cards = [
      card('A-1', 'Waiting on vendor', 'in-progress'),
      card('A-2', 'Code Review', 'in-progress'),
      card('A-3', 'Deploying', 'in-progress'),
      card('A-4', 'in progress', 'in-progress'),
    ]
    expect(boardColumns(cards).map((column) => column.name)).toEqual([
      'In Progress',
      'Review',
      'Waiting on vendor',
      'Deploying',
    ])
  })

  it('orders open cards by priority, then most recently updated; done cards by most recently updated', () => {
    const at = (key: string, stage: JiraCard['stage'], priority: string | null, updated: string) =>
      ({ ...card(key, stage === 'done' ? 'Done' : 'To Do', stage), priority, updated }) as JiraCard
    const cards = [
      at('A-1', 'todo', 'Low', '2026-12-10T00:00:00Z'),
      at('A-2', 'todo', 'High', '2026-12-01T00:00:00Z'),
      at('A-3', 'todo', null, '2026-12-05T00:00:00Z'),
      at('A-4', 'todo', 'Medium', '2026-12-09T00:00:00Z'),
      at('A-5', 'done', 'Highest', '2026-12-01T00:00:00Z'),
      at('A-6', 'done', 'Low', '2026-12-08T00:00:00Z'),
    ]
    const [todo, done] = boardColumns(cards)
    expect(todo!.cards.map((c) => c.key)).toEqual(['A-2', 'A-4', 'A-3', 'A-1'])
    expect(done!.cards.map((c) => c.key)).toEqual(['A-6', 'A-5'])
  })

  it('has no columns without cards', () => {
    expect(boardColumns([])).toEqual([])
  })
})

describe('boardGroups', () => {
  it('puts the columns under their stage with its card count, leaving out empty stages', () => {
    const columns = boardColumns([
      card('A-1', 'In Review', 'in-progress'),
      card('A-2', 'In Progress', 'in-progress'),
      card('A-3', 'In Progress', 'in-progress'),
      card('A-4', 'Done', 'done'),
    ])
    expect(
      boardGroups(columns).map((group) => [group.label, group.count, group.columns.map((c) => c.name)]),
    ).toEqual([
      ['In progress', 3, ['In Progress', 'Review']],
      ['Done', 1, ['Done']],
    ])
  })
})

describe('dropAction', () => {
  const todo = card('A-1', 'To Do', 'todo')
  const column = (name: string, stage: JiraCard['stage'], statuses = [name]) =>
    ({ name, stage, statuses, status: statuses[0]!, cards: [] }) as BoardColumn
  const doing = column('In Progress', 'in-progress')
  const done = column('Done', 'done')

  it('starts working when a To do card without a job goes to In progress', () => {
    expect(dropAction(todo, doing, false)).toBe('start')
  })

  it('only moves the card when it already has a job, or goes anywhere else', () => {
    expect(dropAction(todo, doing, true)).toBe('move')
    expect(dropAction(todo, done, false)).toBe('move')
    expect(dropAction(card('A-2', 'In Progress', 'in-progress'), done, true)).toBe('move')
  })

  it('does nothing in its own column', () => {
    expect(dropAction(todo, column('To Do', 'todo'), false)).toBe('none')
    expect(dropAction(todo, column('Ready', 'todo', ['Selected for Development', 'To Do']), false)).toBe('none')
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

describe('seenStatuses', () => {
  it('keeps the column of a status whose last card left, empty', () => {
    const seen = seenStatuses([], [card('A-1', 'To Do', 'todo'), card('A-2', 'Blocked', 'in-progress')])
    const columns = boardColumns([card('A-1', 'To Do', 'todo'), card('A-2', 'Done', 'done')], seenStatuses(seen, []))
    expect(columns.map(({ name, status, cards }) => [name, status, cards.length])).toEqual([
      ['Ready', 'To Do', 1],
      ['Blocked', 'Blocked', 0],
      ['Done', 'Done', 1],
    ])
  })

  it('still sends a dropped card to the status most cards of the column are in', () => {
    const seen = seenStatuses([], [card('A-1', 'Closed', 'done')])
    expect(boardColumns([card('A-2', 'Done', 'done')], seen)[0]).toMatchObject({ status: 'Done', statuses: ['Done', 'Closed'] })
  })
})

describe('card marks', () => {
  it('tells types by name', () => {
    expect(['Bug', 'User Story', 'Epic', 'Sub-task', 'Spike', null].map(typeMark)).toEqual([
      'bug',
      'story',
      'epic',
      'subtask',
      'task',
      'task',
    ])
  })

  it('knows the common priorities, and none for a name of the team\'s own', () => {
    expect(['Blocker', 'High', 'Medium', 'Lowest', 'P7', null].map(priorityMark)).toEqual([
      'highest',
      'high',
      'medium',
      'low',
      null,
      null,
    ])
  })
})
