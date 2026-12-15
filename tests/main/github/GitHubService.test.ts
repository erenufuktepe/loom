import { describe, expect, it } from 'vitest'
import { GitHubService } from '../../../src/main/github/GitHubService'
import { CommandError } from '../../../src/main/platform/runCommand'

const hit = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  isDraft: false,
  updatedAt: '2026-01-01T00:00:00Z',
  repository: { name: 'app', nameWithOwner: 'acme/app' },
  author: { login: 'sam' },
  ...extra,
})

/** Answers each gh search by the filter flag it carries. */
function fakeGh(results: { mine?: unknown[]; requested?: unknown[]; reviewed?: unknown[] }) {
  const calls: string[][] = []
  const gh = (args: string[]) => {
    calls.push(args)
    const list = args.includes('--author=@me')
      ? results.mine
      : args.includes('user-review-requested:@me')
        ? results.requested
        : results.reviewed
    return Promise.resolve(JSON.stringify(list ?? []))
  }
  return { gh, calls }
}

describe('GitHubService', () => {
  it('lists my open PRs', async () => {
    const { gh } = fakeGh({ mine: [hit(1, { isDraft: true })] })
    await expect(new GitHubService(gh).pullRequests()).resolves.toEqual({
      state: 'ok',
      mine: [
        {
          repo: 'acme/app',
          number: 1,
          title: 'PR 1',
          url: 'https://github.com/acme/app/pull/1',
          draft: true,
          author: 'sam',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      reviewing: [],
    })
  })

  it('only searches open PRs, and leaves my own out of the reviewed list', async () => {
    const { gh, calls } = fakeGh({})
    await new GitHubService(gh).pullRequests()
    expect(calls).toHaveLength(3)
    for (const args of calls) expect(args.slice(0, 3)).toEqual(['search', 'prs', '--state=open'])
    const reviewed = calls.find((args) => args.includes('--reviewed-by=@me'))!
    expect(reviewed.slice(-2)).toEqual(['--', '-author:@me'])
  })

  it('only counts reviews requested from me personally, not from my teams', async () => {
    const { gh, calls } = fakeGh({})
    await new GitHubService(gh).pullRequests()
    expect(calls.flat()).not.toContain('--review-requested=@me')
    const requested = calls.find((args) => args.includes('user-review-requested:@me'))!
    expect(requested.slice(-2)).toEqual(['--', 'user-review-requested:@me'])
  })

  it('puts requested reviews first and counts a PR in both lists once, as requested', async () => {
    const { gh } = fakeGh({ requested: [hit(2)], reviewed: [hit(2), hit(3)] })
    const result = await new GitHubService(gh).pullRequests()
    if (result.state !== 'ok') throw new Error('expected ok')
    expect(result.reviewing.map((pr) => [pr.number, pr.review])).toEqual([
      [2, 'requested'],
      [3, 'reviewed'],
    ])
  })

  it('copes with an author GitHub no longer has', async () => {
    const { gh } = fakeGh({ mine: [hit(4, { author: null })] })
    const result = await new GitHubService(gh).pullRequests()
    expect(result.state === 'ok' && result.mine[0]?.author).toBe('')
  })

  it('says when gh is not installed', async () => {
    const service = new GitHubService(() => Promise.reject(new CommandError('gh is not installed', null, true)))
    await expect(service.pullRequests()).resolves.toMatchObject({ state: 'unavailable', reason: 'gh-missing' })
  })

  it('says when gh is not logged in', async () => {
    const service = new GitHubService(() => Promise.reject(new CommandError('To get started, run: gh auth login', 4)))
    await expect(service.pullRequests()).resolves.toMatchObject({ state: 'unavailable', reason: 'not-logged-in' })
  })

  it('passes other gh errors through', async () => {
    const service = new GitHubService(() => Promise.reject(new CommandError('HTTP 502', 1)))
    await expect(service.pullRequests()).resolves.toEqual({ state: 'unavailable', reason: 'error', message: 'HTTP 502' })
  })
})
