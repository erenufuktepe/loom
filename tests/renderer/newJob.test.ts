import { describe, expect, it } from 'vitest'
import type { JiraCard, SkillInfo } from '@shared/models'
import { cardInput, cardTitle, defaultBranch, offeredCards, startLabel } from '../../src/renderer/src/state/newJob'

const card = (key: string, stage: JiraCard['stage']) =>
  ({ key, summary: 'Fix login', status: 'To Do', stage, type: null, priority: null, url: 'u' }) as JiraCard
const skill = { name: 'dev:ship' } as SkillInfo

describe('offeredCards', () => {
  it('offers To do cards first, then In progress, and leaves Done out', () => {
    const cards = [card('A-1', 'in-progress'), card('A-2', 'done'), card('A-3', 'todo')]
    expect(offeredCards(cards).map((c) => c.key)).toEqual(['A-3', 'A-1'])
  })
})

describe('cardInput', () => {
  it("is the card's prompt for a chat and its key for a skill", () => {
    expect(cardInput(card('A-1', 'todo'), 'jira')).toContain('Work on Jira card A-1: Fix login')
    expect(cardInput(card('A-1', 'todo'), 'skill')).toBe('A-1')
  })
})

describe('defaultBranch', () => {
  it("follows the card's title, else the skill and its input, else the prompt", () => {
    expect(defaultBranch('skill', 'A-1', cardTitle(card('A-1', 'todo')), skill)).toBe('a-1-fix-login')
    expect(defaultBranch('skill', 'A-1', undefined, skill)).toBe('dev-ship-a-1')
    expect(defaultBranch('prompt', 'Retry webhooks', undefined, null)).toBe('retry-webhooks')
  })
})

describe('startLabel', () => {
  it('says a To do card moves to In progress', () => {
    expect(startLabel(card('A-1', 'todo'))).toBe('Start and move to In progress')
    expect(startLabel(card('A-1', 'in-progress'))).toBe('Start job')
    expect(startLabel(null)).toBe('Start job')
  })
})
