import { describe, expect, it } from 'vitest'
import type { JiraCard, SkillInfo } from '@shared/models'
import { cardStarts, skillStarts, withStart } from '../../src/renderer/src/state/starts'
import { fakeJob } from '../fixtures'

describe('cardStarts', () => {
  const card = (key: string, stage: JiraCard['stage'], suggestedProjectId: string | null) => ({ key, stage, suggestedProjectId }) as JiraCard
  const cards = [card('A-1', 'todo', 'p1'), card('A-2', 'in-progress', 'p1'), card('B-1', 'todo', null), card('B-2', 'todo', 'p2')]

  it('offers To do cards: any for a general chat, else the ones of that repo', () => {
    expect(cardStarts(cards, null, 2).map((c) => c.key)).toEqual(['A-1', 'B-1'])
    expect(cardStarts(cards, 'p1', 3).map((c) => c.key)).toEqual(['A-1'])
  })
})

it("puts the skills a repo's jobs ran first, latest first, then the others", () => {
  const skills = ['init', 'review', 'ship', 'notes'].map((name) => ({ name }) as SkillInfo)
  const jobs = [
    fakeJob('a', { projectId: 'p1', skill: 'notes', updatedAt: 1 }),
    fakeJob('b', { projectId: 'p1', skill: 'ship', updatedAt: 5 }),
    fakeJob('c', { projectId: 'p1', skill: 'ship', updatedAt: 3 }),
    fakeJob('d', { projectId: 'p1', skill: 'removed', updatedAt: 9 }),
    fakeJob('e', { projectId: 'p2', skill: 'review', updatedAt: 9 }),
  ]
  expect(skillStarts(skills, jobs, 'p1', 3).map((skill) => skill.name)).toEqual(['ship', 'notes', 'init'])
})

describe('withStart', () => {
  it('replaces what the pick before it filled in', () => {
    expect(withStart('', '/review ', null)).toBe('/review ')
    expect(withStart('/review ', '/ship ', '/review ')).toBe('/ship ')
  })

  it('keeps your own words, after a skill and above a card', () => {
    expect(withStart('the parser', '/review ', null)).toBe('/review the parser')
    expect(withStart('/review the parser', '/ship ', '/review ')).toBe('/ship the parser')
    expect(withStart('Keep it small', 'Work on A-1', null)).toBe('Keep it small\n\nWork on A-1')
  })
})
