import { describe, expect, it, vi } from 'vitest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Job, NewJobInput } from '@shared/models'
import { GeneralChatTools, type GeneralChatDeps, type RepoEntry } from '../../../src/main/agent/GeneralChatTools'
import { fakeJob } from '../../fixtures'

const repos: RepoEntry[] = [
  { id: 'p1', name: 'storefront', path: '/work/storefront', where: 'this computer' },
  { id: 'p2', name: 'billing', path: '/work/billing', where: 'this computer' },
  { id: 'p3', name: 'billing', path: '/home/me/billing', where: 'dev' },
]

function setup(patch: Partial<GeneralChatDeps> = {}) {
  const started: NewJobInput[] = []
  const asked: { toolName: string; input: Record<string, unknown>; title: string }[] = []
  const jobs: Job[] = [
    fakeJob('j1', { projectId: 'p1', title: 'Fix checkout', status: 'running' }),
    fakeJob('j2', { projectId: 'p2', title: 'Migrate', lastOutcome: 'done' }),
    fakeJob('g1', { projectId: 'general', title: 'Plan the week' }),
  ]
  const deps: GeneralChatDeps = {
    repos: () => repos,
    jobs: () => jobs,
    startJob: (input) => {
      started.push(input)
      return Promise.resolve(fakeJob('new', { projectId: input.projectId, title: input.title ?? 'Untitled' }))
    },
    lastReply: (jobId) => (jobId === 'j2' ? 'Migrated 3 tables.' : null),
    ask: (_jobId, toolName, input, title) => {
      asked.push({ toolName, input, title })
      return Promise.resolve(true)
    },
    ...patch,
  }
  return { tools: new GeneralChatTools(deps), started, asked }
}

const textOf = (result: CallToolResult) => result.content.map((part) => (part.type === 'text' ? part.text : '')).join('')

describe('GeneralChatTools', () => {
  it('lists repos with id, name, folder and machine', () => {
    const { tools } = setup()
    expect(textOf(tools.listRepos())).toBe(
      'p1\tstorefront\t/work/storefront\tthis computer\np2\tbilling\t/work/billing\tthis computer\np3\tbilling\t/home/me/billing\tdev',
    )
  })

  it('asks the user, then starts a job on a branch named from the title', async () => {
    const { tools, started, asked } = setup()
    const result = await tools.startJob('g1', { repo: 'Storefront', prompt: 'Fix the flaky test', title: 'Fix flaky test' })
    expect(asked).toEqual([
      {
        toolName: 'Start job',
        input: { repo: 'storefront', branch: 'fix-flaky-test', prompt: 'Fix the flaky test' },
        title: 'Start a job in storefront on fix-flaky-test',
      },
    ])
    expect(started).toEqual([
      expect.objectContaining({ projectId: 'p1', kind: 'chat', prompt: 'Fix the flaky test', branch: 'fix-flaky-test' }),
    ])
    // Left out, so the job starts with the last choices and doesn't replace them.
    expect(started[0]).not.toHaveProperty('model')
    expect(started[0]).not.toHaveProperty('effort')
    expect(result.isError).toBeUndefined()
    expect(textOf(result)).toContain('Started job new')
  })

  it('leads the branch with the Jira key and takes the prompt line when there is no title', async () => {
    const { tools, started } = setup()
    await tools.startJob('g1', { repo: 'p1', prompt: 'Add retries\nmore detail', jiraKey: 'APP-7' })
    expect(started[0]).toMatchObject({ branch: 'app-7-add-retries', jiraKey: 'APP-7', title: undefined })
  })

  it('starts nothing when the user declines', async () => {
    const { tools, started } = setup({ ask: () => Promise.resolve(false) })
    const result = await tools.startJob('g1', { repo: 'p1', prompt: 'Go' })
    expect(started).toEqual([])
    expect(result).toMatchObject({ isError: true })
    expect(textOf(result)).toContain('declined')
  })

  it('refuses a name two repos share, an unknown repo and an empty prompt, without asking', async () => {
    const ask = vi.fn()
    const { tools } = setup({ ask })
    expect(textOf(await tools.startJob('g1', { repo: 'billing', prompt: 'Go' }))).toContain('p2 (this computer), p3 (dev)')
    expect(textOf(await tools.startJob('g1', { repo: 'nope', prompt: 'Go' }))).toContain('No repo named nope')
    expect(textOf(await tools.startJob('g1', { repo: 'p1', prompt: '  ' }))).toContain('empty')
    expect(ask).not.toHaveBeenCalled()
  })

  it('reports a job that could not start', async () => {
    const { tools } = setup({ startJob: () => Promise.reject(new Error('branch exists')) })
    const result = await tools.startJob('g1', { repo: 'p1', prompt: 'Go' })
    expect(result).toMatchObject({ isError: true })
    expect(textOf(result)).toContain('branch exists')
  })

  it("lists jobs in your repos, not general chats', with their state", () => {
    const { tools } = setup()
    expect(textOf(tools.listJobs())).toBe('j1\tFix checkout\tstorefront\trunning\tno branch\nj2\tMigrate\tbilling\tdone\tno branch')
  })

  it("reads a job's latest reply", () => {
    const { tools } = setup()
    expect(textOf(tools.jobReply('j2'))).toBe('Migrate (done)\n\nMigrated 3 tables.')
    expect(textOf(tools.jobReply('j1'))).toContain('No reply yet.')
    expect(tools.jobReply('zzz')).toMatchObject({ isError: true })
  })

  it('gives the session its tool server, allows its tools and says where it runs', () => {
    const { tools } = setup()
    const extras = tools.extras('g1', '/work on this computer')
    expect(Object.keys(extras.mcpServers)).toEqual(['loom'])
    expect(extras.allowedTools).toEqual([
      'mcp__loom__list_repos',
      'mcp__loom__start_job',
      'mcp__loom__list_jobs',
      'mcp__loom__job_reply',
    ])
    expect(extras.appendSystemPrompt).toContain('/work on this computer')
  })
})
