import { describe, expect, it } from 'vitest'
import { JiraResultParser } from '../../../src/main/jira/JiraResultParser'

const parser = new JiraResultParser()
const site = { id: 'cloud-1', name: 'Acme', url: 'https://acme.atlassian.net' }

const issue = {
  key: 'APP-12',
  fields: {
    summary: 'Fix login',
    status: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    issuetype: { name: 'Bug' },
    updated: '2026-12-01T10:00:00.000+0000',
    project: { key: 'APP', name: 'App' },
  },
}

describe('JiraResultParser', () => {
  it('reads sites from a bare array or a wrapped one, trimming the trailing slash', () => {
    const resources = [{ id: 'cloud-1', name: 'Acme', url: 'https://acme.atlassian.net/', scopes: [] }]
    expect(parser.sites(resources)).toEqual([site])
    expect(parser.sites({ resources })).toEqual([site])
  })

  it('reads the v2 shape (cloudId, products) and keeps only sites with Jira', () => {
    const result = {
      data: {
        resources: [
          { cloudId: 'cloud-1', url: 'https://acme.atlassian.net', products: [{ id: 'confluence' }, { id: 'jira' }] },
          { cloudId: 'cloud-2', url: 'https://wiki-only.atlassian.net', products: [{ id: 'confluence' }] },
        ],
      },
    }
    expect(parser.sites(result)).toEqual([{ id: 'cloud-1', name: 'acme.atlassian.net', url: 'https://acme.atlassian.net' }])
  })

  it('names a site by its host when it has no name', () => {
    expect(parser.sites([{ id: 'x', url: 'https://x.atlassian.net' }])[0]?.name).toBe('x.atlassian.net')
  })

  it('turns a search result into cards', () => {
    expect(parser.cards({ issues: [issue], total: 1 }, site)).toEqual([
      {
        key: 'APP-12',
        projectKey: 'APP',
        summary: 'Fix login',
        status: 'In Review',
        stage: 'in-progress',
        type: 'Bug',
        priority: 'High',
        updated: '2026-12-01T10:00:00.000+0000',
        url: 'https://acme.atlassian.net/browse/APP-12',
      },
    ])
  })

  it('finds issues nested deeper and fills gaps', () => {
    const sparse = { key: 'OPS-3', fields: { summary: 'Rotate keys' } }
    const [card] = parser.cards({ data: { search: { issues: [sparse] } } }, site)
    expect(card).toMatchObject({ key: 'OPS-3', projectKey: 'OPS', status: '', type: null, priority: null })
  })

  it('returns nothing for results it does not recognise', () => {
    expect(parser.cards('No issues found', site)).toEqual([])
    expect(parser.cards({ issues: [] }, site)).toEqual([])
  })

  it("sorts cards by Jira's status category, so custom status names land in the right list", () => {
    const withCategory = (key: string, category?: string) => ({
      key,
      fields: { summary: key, status: { name: 'Whatever', ...(category ? { statusCategory: { key: category } } : {}) } },
    })
    const cards = parser.cards(
      [withCategory('A-1', 'new'), withCategory('A-2', 'indeterminate'), withCategory('A-3'), withCategory('A-4', 'done')],
      site,
    )
    expect(cards.map((card) => [card.key, card.stage])).toEqual([
      ['A-1', 'todo'],
      ['A-2', 'in-progress'],
      ['A-3', 'in-progress'],
      ['A-4', 'done'],
    ])
  })

  it('reads the status category in the other shapes servers send, and falls back on common status names', () => {
    const withStatus = (key: string, status: object) => ({ key, fields: { summary: key, status } })
    const cards = parser.cards(
      [
        withStatus('A-1', { name: 'Backlog', statusCategory: { name: 'To Do' } }),
        withStatus('A-2', { name: 'Shipped', statusCategory: { id: 3 } }),
        withStatus('A-3', { name: 'Parked', statusCategory: { colorName: 'blue-gray' } }),
        withStatus('A-4', { name: 'Staging', category: 'In Progress' }),
        withStatus('A-5', { name: 'Finished', category: 'Done' }),
        withStatus('A-6', { name: 'Selected for Development' }),
        withStatus('A-7', { name: 'Closed' }),
        withStatus('A-8', { name: 'QA Testing' }),
        withStatus('A-9', { name: 'Done', statusCategory: { key: 'indeterminate' } }),
      ],
      site,
    )
    expect(cards.map((card) => card.stage)).toEqual([
      'todo',
      'done',
      'todo',
      'in-progress',
      'done',
      'todo',
      'done',
      'in-progress',
      'in-progress',
    ])
  })

  it("reads an issue's transitions with their target status category", () => {
    const result = {
      content: {
        transitions: [
          { id: '11', name: 'Back to backlog', to: { name: 'Backlog', statusCategory: { key: 'new' } } },
          { id: 21, name: 'Start', to: { name: 'Doing', statusCategory: { key: 'indeterminate' } } },
          { id: '31', name: 'Odd', to: { name: 'Odd' } },
        ],
      },
    }
    expect(parser.transitions(result)).toEqual([
      { id: '11', name: 'Back to backlog', to: 'Backlog', category: 'new' },
      { id: '21', name: 'Start', to: 'Doing', category: 'indeterminate' },
      { id: '31', name: 'Odd', to: 'Odd', category: null },
    ])
  })

  it('finds no transitions in results it does not recognise', () => {
    expect(parser.transitions('No transitions')).toEqual([])
    expect(parser.transitions({ transitions: [] })).toEqual([])
  })
})
