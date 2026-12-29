import { describe, expect, it } from 'vitest'
import type { JiraCard, SkillInfo } from '@shared/models'
import { cardInput, canStartJob, cardTitle, defaultBranch, offeredCards, startLabel } from '../../src/renderer/src/state/newJob'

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

describe('canStartJob', () => {
  const form = { hasInput: true, hasCard: true, isolate: true, repo: undefined, branch: 'fix' }
  const repo = { branch: 'main', changed: 0 }

  it('waits for the repo when a separate branch is asked for, so the job never lands in your checkout', () => {
    expect(canStartJob(form)).toBe(false)
    expect(canStartJob({ ...form, repo: { status: 'loading' } })).toBe(false)
    expect(canStartJob({ ...form, repo: { status: 'ready', repo: null, failed: true } })).toBe(false)
    expect(canStartJob({ ...form, repo: { status: 'ready', repo } })).toBe(true)
    expect(canStartJob({ ...form, repo: { status: 'ready', repo }, branch: ' ' })).toBe(false)
  })

  it('needs no repo without a separate branch, or in a folder without git', () => {
    expect(canStartJob({ ...form, isolate: false })).toBe(true)
    expect(canStartJob({ ...form, repo: { status: 'ready', repo: null } })).toBe(true)
    expect(canStartJob({ ...form, isolate: false, hasInput: false })).toBe(false)
  })
})
