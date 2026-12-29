import { describe, expect, it } from 'vitest'
import { GitHubService, runGh } from '../../../src/main/github/GitHubService'
import { CommandError } from '../../../src/main/platform/runCommand'

const review = (login: string | null, state: string) => ({ state, author: login ? { login } : null })

const node = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  isDraft: false,
  updatedAt: '2026-01-01T00:00:00Z',
  repository: { nameWithOwner: 'acme/app' },
  author: { login: 'sam' },
  reviewDecision: null,
  latestReviews: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
  ...extra,
})

/** Answers the one GraphQL call with these search results. */
function fakeGh(results: { mine?: unknown[]; requested?: unknown[]; reviewed?: unknown[] }, viewer = 'me') {
  const calls: string[][] = []
  const gh = (args: string[]) => {
    calls.push(args)
    const nodes = (list?: unknown[]) => ({ nodes: list ?? [] })
    const data = { viewer: { login: viewer }, mine: nodes(results.mine), requested: nodes(results.requested), reviewed: nodes(results.reviewed) }
    return Promise.resolve(JSON.stringify({ data }))
  }
  return { gh, calls }
}

async function ok(gh: (args: string[]) => Promise<string>) {
  const result = await new GitHubService(gh).pullRequests()
  if (result.state !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(result)}`)
  return result
}

describe('GitHubService', () => {
  it('lists my open PRs with their review decision, who reviewed, and checks', async () => {
    const { gh } = fakeGh({
      mine: [node(1, { headRefName: 'app-1-fix', reviewDecision: 'APPROVED', latestReviews: { nodes: [review('ana', 'APPROVED'), review('bo', 'COMMENTED')] } })],
    })
    expect((await ok(gh)).mine).toEqual([
      {
        repo: 'acme/app',
        number: 1,
        title: 'PR 1',
        url: 'https://github.com/acme/app/pull/1',
        draft: false,
        author: 'sam',
        updatedAt: '2026-01-01T00:00:00Z',
        branch: 'app-1-fix',
        reviewState: 'approved',
        approvedBy: ['ana'],
        changesRequestedBy: [],
        checks: 'passing',
      },
    ])
  })

  it('asks GitHub once, for open PRs: mine, requested from me personally, and reviewed by me', async () => {
    const { gh, calls } = fakeGh({})
    await ok(gh)
    expect(calls).toHaveLength(1)
    const args = calls[0]!
    expect(args.slice(0, 2)).toEqual(['api', 'graphql'])
    const queries = args.filter((arg) => arg.includes('is:pr'))
    expect(queries).toHaveLength(3)
    for (const query of queries) expect(query).toContain('is:open')
    expect(queries.some((q) => q.includes('author:@me') && !q.includes('-author'))).toBe(true)
    // Not review-requested: that also matches requests to teams you're on.
    expect(queries.some((q) => q.includes('user-review-requested:@me'))).toBe(true)
    expect(queries.some((q) => q.includes('reviewed-by:@me') && q.includes('-author:@me'))).toBe(true)
  })

  it('works out the review state from the reviews when the repo requires none', async () => {
    const { gh } = fakeGh({
      mine: [
        node(1, { latestReviews: { nodes: [review('ana', 'APPROVED')] } }),
        node(2, { latestReviews: { nodes: [review('ana', 'APPROVED'), review('bo', 'CHANGES_REQUESTED')] } }),
        node(3),
        node(4, { reviewDecision: 'REVIEW_REQUIRED' }),
        node(5, { reviewDecision: 'CHANGES_REQUESTED', latestReviews: { nodes: [review('bo', 'CHANGES_REQUESTED')] } }),
      ],
    })
    const mine = (await ok(gh)).mine
    expect(mine.map((pr) => pr.reviewState)).toEqual(['approved', 'changes-requested', 'waiting', 'waiting', 'changes-requested'])
    expect(mine[1]!.changesRequestedBy).toEqual(['bo'])
  })

  it('maps the checks of the last commit, and none when there are no checks', async () => {
    const checks = (state: string | null) => ({ commits: { nodes: [{ commit: { statusCheckRollup: state ? { state } : null } }] } })
    const { gh } = fakeGh({
      mine: [
        node(1, checks('SUCCESS')),
        node(2, checks('FAILURE')),
        node(3, checks('ERROR')),
        node(4, checks('PENDING')),
        node(5, checks('EXPECTED')),
        node(6, checks(null)),
        node(7, { commits: { nodes: [] } }),
      ],
    })
    expect((await ok(gh)).mine.map((pr) => pr.checks)).toEqual(['passing', 'failing', 'failing', 'running', 'running', null, null])
  })

  it('puts requested reviews first, counts a PR in both lists once as requested, and shows my own review', async () => {
    const { gh } = fakeGh(
      {
        requested: [node(2)],
        reviewed: [
          node(2),
          node(3, { latestReviews: { nodes: [review('me', 'APPROVED'), review('ana', 'CHANGES_REQUESTED')] } }),
          node(4, { latestReviews: { nodes: [review('me', 'CHANGES_REQUESTED')] } }),
          node(5, { latestReviews: { nodes: [review('me', 'COMMENTED')] } }),
        ],
      },
      'me',
    )
    expect((await ok(gh)).reviewing.map((pr) => [pr.number, pr.review])).toEqual([
      [2, 'requested'],
      [3, 'approved'],
      [4, 'changes-requested'],
      [5, 'commented'],
    ])
  })

  it('copes with authors GitHub no longer has', async () => {
    const { gh } = fakeGh({ mine: [node(4, { author: null, latestReviews: { nodes: [review(null, 'APPROVED')] } })] })
    const pr = (await ok(gh)).mine[0]!
    expect(pr.author).toBe('')
    expect(pr.approvedBy).toEqual([])
  })

  it('lists the rest when GitHub leaves out what the login cannot read', async () => {
    const mine = [null, node(1, { latestReviews: null, commits: null })]
    const data = { viewer: { login: 'me' }, mine: { nodes: mine }, requested: null, reviewed: { nodes: [] } }
    const result = await ok(() => Promise.resolve(JSON.stringify({ data, errors: [{ message: 'SAML' }] })))
    expect(result.mine).toMatchObject([{ number: 1, reviewState: 'waiting', checks: null }])
    expect(result.reviewing).toEqual([])
  })

  it('passes GraphQL errors through', async () => {
    const service = new GitHubService(() => Promise.resolve(JSON.stringify({ errors: [{ message: 'Something went wrong' }] })))
    await expect(service.pullRequests()).resolves.toEqual({ state: 'unavailable', reason: 'error', message: 'Something went wrong' })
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

describe('runGh', () => {
  // Node stands in for gh: a real process with an exit code and output.
  const run = (script: string, timeout?: number) => runGh(['-e', script], process.execPath, timeout)

  it('takes an answer with data even when gh fails because part of it has an error', async () => {
    const answer = JSON.stringify({ data: { viewer: { login: 'me' } }, errors: [{ message: 'SAML' }] })
    await expect(run(`console.log(${JSON.stringify(answer)}); process.exitCode = 1`)).resolves.toContain('viewer')
  })

  it("fails with gh's own message and exit code when there is no data", async () => {
    const failed = run(`console.log('{"data":null}'); console.error('bad credentials'); process.exitCode = 4`)
    await expect(failed).rejects.toMatchObject({ message: 'bad credentials', exitCode: 4 })
  })

  it('gives up on a gh that never answers, and says when there is none', async () => {
    await expect(run('setInterval(() => {}, 1000)', 200)).rejects.toThrow("GitHub didn't answer")
    await expect(runGh([], 'loom-no-such-gh')).rejects.toMatchObject({ missing: true })
  })
})
