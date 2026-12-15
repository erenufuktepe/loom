import { beforeEach, describe, expect, it } from 'vitest'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import type { JiraStatus } from '@shared/models'
import { JiraService } from '../../../src/main/jira/JiraService'
import { SettingsStore } from '../../../src/main/settings/SettingsStore'
import { FakeJiraAuth, FakeToolCaller, memoryDatabase } from '../../fixtures'

const acme = { id: 'c1', name: 'Acme', url: 'https://acme.atlassian.net' }
const other = { id: 'c2', name: 'Other', url: 'https://other.atlassian.net' }
const issue = (key: string) => ({ key, fields: { summary: `Do ${key}`, status: { name: 'In Progress' } } })

describe('JiraService', () => {
  let mcp: FakeToolCaller
  let auth: FakeJiraAuth
  let settings: SettingsStore
  let statuses: JiraStatus[]
  let clock: number
  let service: JiraService

  beforeEach(() => {
    mcp = new FakeToolCaller()
    auth = new FakeJiraAuth()
    settings = new SettingsStore(memoryDatabase())
    statuses = []
    clock = 0
    service = new JiraService(mcp, settings, auth, (status) => statuses.push(status), () => clock, 60_000)
    mcp.connect = (options) => {
      auth.signedIn = options.interactive || auth.signedIn
      return Promise.resolve()
    }
  })

  const connectTo = async (...sites: (typeof acme)[]) => {
    mcp.responses.set('getAccessibleAtlassianResources', sites)
    return service.connect()
  }

  it('starts disconnected', () => {
    expect(service.status()).toEqual({ state: 'disconnected', message: undefined })
  })

  it('picks the only site automatically', async () => {
    await expect(connectTo(acme)).resolves.toEqual({ state: 'connected', site: acme })
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected'])
  })

  it('asks which site when there are several, then remembers the choice', async () => {
    await expect(connectTo(acme, other)).resolves.toEqual({ state: 'choose-site', sites: [acme, other] })
    expect(service.selectSite('c2')).toEqual({ state: 'connected', site: other })
    expect(service.status()).toEqual({ state: 'connected', site: other })
  })

  it('reports a failed sign-in as a message on the disconnected state', async () => {
    mcp.connect = () => Promise.reject(new Error('Sign-in cancelled'))
    await expect(service.connect()).resolves.toEqual({ state: 'disconnected', message: 'Sign-in cancelled' })
  })

  it('says so when the account has no Jira site', async () => {
    await expect(connectTo()).resolves.toMatchObject({ state: 'disconnected', message: expect.stringContaining('no Jira site') })
  })

  it('searches the chosen site for my to-do and in-progress cards', async () => {
    await connectTo(acme)
    mcp.responses.set('searchJiraIssuesUsingJql', { issues: [issue('APP-1')] })
    const cards = await service.cards()
    expect(cards.map((c) => c.key)).toEqual(['APP-1'])
    const search = mcp.calls.find((c) => c.name === 'searchJiraIssuesUsingJql')!
    expect(search.args).toMatchObject({ cloudId: 'c1', maxResults: 100 })
    expect(search.args.jql).toContain('assignee = currentUser()')
    expect(search.args.jql).toContain('statusCategory in ("To Do", "In Progress")')
    expect(search.args.jql).toContain('statusCategory = Done AND updated >= -14d')
  })

  it('serves from cache until it is stale or a refresh is asked for', async () => {
    await connectTo(acme)
    mcp.responses.set('searchJiraIssuesUsingJql', { issues: [issue('APP-1')] })
    const searches = () => mcp.calls.filter((c) => c.name === 'searchJiraIssuesUsingJql').length
    await service.cards()
    await service.cards()
    expect(searches()).toBe(1)
    await service.cards(true)
    expect(searches()).toBe(2)
    clock = 61_000
    await service.cards()
    expect(searches()).toBe(3)
  })

  it('suggests the folder last used for a Jira project', async () => {
    await connectTo(acme)
    mcp.responses.set('searchJiraIssuesUsingJql', { issues: [issue('APP-1'), issue('OPS-2')] })
    service.rememberFolder('APP-9', 'project-1')
    const cards = await service.cards()
    expect(cards.map((c) => c.suggestedProjectId)).toEqual(['project-1', null])
  })

  it('signs out when the server rejects the stored sign-in', async () => {
    await connectTo(acme)
    mcp.responses.set('searchJiraIssuesUsingJql', new UnauthorizedError('expired'))
    await expect(service.cards(true)).resolves.toEqual([])
    expect(service.status()).toEqual({ state: 'disconnected', message: expect.stringContaining('expired') })
    expect(auth.signedIn).toBe(false)
  })

  it('passes other search errors to the caller', async () => {
    await connectTo(acme)
    mcp.responses.set('searchJiraIssuesUsingJql', new Error('rate limited'))
    await expect(service.cards(true)).rejects.toThrow('rate limited')
    expect(service.status().state).toBe('connected')
  })

  describe('moveToInProgress', () => {
    const transition = (id: string, category: string) => ({ id, name: `Go ${id}`, to: { statusCategory: { key: category } } })
    const todo = (key: string) => ({ key, fields: { summary: key, status: { name: 'Ready', statusCategory: { key: 'new' } } } })

    it('applies the first transition into the In Progress category, not the first one listed', async () => {
      await connectTo(acme)
      mcp.responses.set('getTransitionsForJiraIssue', {
        transitions: [transition('11', 'done'), transition('21', 'indeterminate'), transition('31', 'indeterminate')],
      })
      await service.moveToInProgress('APP-1')
      expect(mcp.calls.find((c) => c.name === 'getTransitionsForJiraIssue')!.args).toEqual({
        cloudId: 'c1',
        issueIdOrKey: 'APP-1',
      })
      expect(mcp.calls.find((c) => c.name === 'transitionJiraIssue')!.args).toEqual({
        cloudId: 'c1',
        issueIdOrKey: 'APP-1',
        transition: { id: '21' },
      })
    })

    it('says so when the workflow has no step into In Progress', async () => {
      await connectTo(acme)
      mcp.responses.set('searchJiraIssuesUsingJql', { issues: [todo('APP-1')] })
      await service.cards()
      mcp.responses.set('getTransitionsForJiraIssue', { transitions: [transition('11', 'done')] })
      await expect(service.moveToInProgress('APP-1')).rejects.toThrow(
        "There's no step from Ready to In Progress for APP-1.",
      )
      expect(mcp.calls.some((c) => c.name === 'transitionJiraIssue')).toBe(false)
    })

    it('signs out when the stored sign-in is rejected, and reports it', async () => {
      await connectTo(acme)
      mcp.responses.set('getTransitionsForJiraIssue', new UnauthorizedError('expired'))
      await expect(service.moveToInProgress('APP-1')).rejects.toThrow('Your Jira sign-in expired. Connect again.')
      expect(service.status()).toEqual({ state: 'disconnected', message: expect.stringContaining('expired') })
      expect(auth.signedIn).toBe(false)
    })

    it('refetches the cards after a move', async () => {
      await connectTo(acme)
      mcp.responses.set('searchJiraIssuesUsingJql', { issues: [todo('APP-1')] })
      mcp.responses.set('getTransitionsForJiraIssue', { transitions: [transition('21', 'indeterminate')] })
      const searches = () => mcp.calls.filter((c) => c.name === 'searchJiraIssuesUsingJql').length
      await service.cards()
      await service.moveToInProgress('APP-1')
      await service.cards()
      expect(searches()).toBe(2)
    })

    it("doesn't keep a search that started before a move", async () => {
      await connectTo(acme)
      let finishOldSearch!: (value: unknown) => void
      mcp.responses.set('searchJiraIssuesUsingJql', new Promise((done) => (finishOldSearch = done)))
      mcp.responses.set('getTransitionsForJiraIssue', { transitions: [transition('21', 'indeterminate')] })
      const searches = () => mcp.calls.filter((c) => c.name === 'searchJiraIssuesUsingJql').length
      const before = service.cards(true)
      await service.moveToInProgress('APP-1')
      const moved = { key: 'APP-1', fields: { summary: 'APP-1', status: { name: 'Doing', statusCategory: { key: 'indeterminate' } } } }
      mcp.responses.set('searchJiraIssuesUsingJql', { issues: [moved] })
      finishOldSearch({ issues: [todo('APP-1')] })
      await expect(before).resolves.toEqual([expect.objectContaining({ key: 'APP-1', stage: 'in-progress' })])
      await expect(service.cards()).resolves.toEqual([expect.objectContaining({ stage: 'in-progress' })])
      expect(searches()).toBe(2)
    })

    it('moves to a named status with the step into it, whatever its category', async () => {
      await connectTo(acme)
      const to = (id: string, name: string) => ({ id, name: `Go ${id}`, to: { name, statusCategory: { key: 'indeterminate' } } })
      mcp.responses.set('getTransitionsForJiraIssue', { transitions: [to('21', 'Doing'), to('41', 'In Review')] })
      await service.moveTo('APP-1', 'In Review')
      expect(mcp.calls.find((c) => c.name === 'transitionJiraIssue')!.args).toMatchObject({ transition: { id: '41' } })
      await expect(service.moveTo('APP-1', 'Shipped')).rejects.toThrow("There's no step from its status to Shipped for APP-1.")
    })

    it('refuses while disconnected', async () => {
      await expect(service.moveToInProgress('APP-1')).rejects.toThrow('not connected')
      expect(mcp.calls).toEqual([])
    })
  })

  it('returns no cards while disconnected', async () => {
    await expect(service.cards()).resolves.toEqual([])
    expect(mcp.calls).toEqual([])
  })

  it('disconnect signs out and forgets the site', async () => {
    await connectTo(acme)
    await expect(service.disconnect()).resolves.toEqual({ state: 'disconnected', message: undefined })
    expect(auth.signedIn).toBe(false)
    expect(mcp.closed).toBeGreaterThan(0)
  })
})
