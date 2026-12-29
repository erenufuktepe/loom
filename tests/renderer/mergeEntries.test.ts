import { describe, expect, it } from 'vitest'
import { mergeEntries } from '../../src/renderer/src/state/store'

const entry = (seq: number, text = `m${seq}`) => ({ seq, item: { kind: 'user' as const, text } })

describe('mergeEntries', () => {
  it('keeps one entry per sequence number, in order', () => {
    expect(mergeEntries([entry(1), entry(2)], [entry(2), entry(3)])).toEqual([entry(1), entry(2), entry(3)])
  })

  it('sorts live entries that arrived before the loaded ones', () => {
    expect(mergeEntries([entry(3)], [entry(1), entry(2)]).map((e) => e.seq)).toEqual([1, 2, 3])
  })

  it('adds the newest entry without changing the list it was given', () => {
    const list = [entry(1), entry(2)]
    expect(mergeEntries(list, [entry(3)])).toEqual([entry(1), entry(2), entry(3)])
    expect(list).toHaveLength(2)
    expect(mergeEntries([], [entry(1)])).toEqual([entry(1)])
  })

  it('takes a single entry that is older or already there', () => {
    expect(mergeEntries([entry(1), entry(3)], [entry(2)]).map((e) => e.seq)).toEqual([1, 2, 3])
    expect(mergeEntries([entry(1), entry(2)], [entry(2, 'new')])).toEqual([entry(1), entry(2, 'new')])
  })
})

describe('cardPrompt', () => {
  it('names the card, its state and link, and asks to read it first', async () => {
    const { cardPrompt } = await import('../../src/renderer/src/state/store')
    const prompt = cardPrompt({
      key: 'APP-1',
      projectKey: 'APP',
      summary: 'Fix login',
      status: 'In Progress',
      stage: 'in-progress',
      type: 'Bug',
      priority: null,
      updated: null,
      url: 'https://acme.atlassian.net/browse/APP-1',
      suggestedProjectId: null,
    })
    expect(prompt).toContain('Jira card APP-1: Fix login')
    expect(prompt).toContain('Status: In Progress · Bug\n')
    expect(prompt).toContain('https://acme.atlassian.net/browse/APP-1')
    expect(prompt).toMatch(/Read the full card/)
  })
})
