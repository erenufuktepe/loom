import { describe, expect, it } from 'vitest'
import type { JiraCard, SkillInfo } from '@shared/models'
import { cardInput, cardTitle, defaultBranch, offeredCards, startBlocker, startLabel, startPlan } from '../../src/renderer/src/state/newJob'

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

describe('startBlocker', () => {
  const form = { source: 'prompt' as const, hasInput: true, hasCard: true, isolate: true, repo: undefined, branch: 'fix' }
  const repo = { branch: 'main', changed: 0 }

  it('waits for the repo when a separate branch is asked for, so the job never lands in your checkout', () => {
    expect(startBlocker(form)).toBe('Reading the repo…')
    expect(startBlocker({ ...form, repo: { status: 'loading' } })).toBe('Reading the repo…')
    expect(startBlocker({ ...form, repo: { status: 'ready', repo: null, failed: true } })).toBe("The repo can't be read")
    expect(startBlocker({ ...form, repo: { status: 'ready', repo } })).toBeNull()
    expect(startBlocker({ ...form, repo: { status: 'ready', repo }, branch: ' ' })).toBe('Name the branch')
  })

  it('needs no repo without a separate branch, or in a folder without git', () => {
    expect(startBlocker({ ...form, isolate: false })).toBeNull()
    expect(startBlocker({ ...form, repo: { status: 'ready', repo: null } })).toBeNull()
  })

  it('says what is missing: the card, the skill or the words', () => {
    expect(startBlocker({ ...form, source: 'jira', hasCard: false, hasInput: false })).toBe('Pick a card first')
    expect(startBlocker({ ...form, source: 'skill', hasInput: false })).toBe('Pick a skill first')
    expect(startBlocker({ ...form, hasInput: false })).toBe('Say what Claude should do')
  })
})

describe('startPlan', () => {
  const ready = (changed: number) => ({ status: 'ready' as const, repo: { branch: 'main', changed } })

  it('says whether your checkout is used, and what waits in it', () => {
    expect(startPlan('demo', ready(0), false)).toBe('Works in your checkout of demo, on main.')
    expect(startPlan('demo', ready(1), false)).toBe('Works in your checkout of demo, on main, with your 1 uncommitted file.')
    expect(startPlan('demo', ready(3), true)).toBe(
      'Works in a new copy of demo, on its own branch from main. Your checkout stays as it is.',
    )
  })

  it('claims no branch for a folder without git or a repo not read yet', () => {
    expect(startPlan('notes', { status: 'ready', repo: null }, true)).toContain("isn't a git repo")
    expect(startPlan('demo', { status: 'loading' }, true)).toBe('Works in demo.')
    expect(startPlan('demo', { status: 'ready', repo: null, failed: true }, false)).toBe('Works in demo.')
  })
})
