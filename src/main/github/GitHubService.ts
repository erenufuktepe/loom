import type { GitHubPullRequests, PullRequest, ReviewPullRequest } from '@shared/models'
import { CommandError, runCommand } from '../platform/runCommand'

/** Runs `gh` with the given arguments and resolves with stdout. */
export type GhRunner = (args: string[]) => Promise<string>

const OPEN = 'is:pr is:open archived:false sort:updated-desc'
const SEARCHES = {
  mine: `${OPEN} author:@me`,
  // Not review-requested: that also matches requests to teams you're on.
  requested: `${OPEN} user-review-requested:@me`,
  reviewed: `${OPEN} reviewed-by:@me -author:@me`,
}

/** One request for all three lists, with each PR's review decision, latest reviews and last commit's checks. */
const QUERY = `query($mine: String!, $requested: String!, $reviewed: String!) {
  viewer { login }
  mine: search(query: $mine, type: ISSUE, first: 50) { nodes { ...pr } }
  requested: search(query: $requested, type: ISSUE, first: 50) { nodes { ...pr } }
  reviewed: search(query: $reviewed, type: ISSUE, first: 50) { nodes { ...pr } }
}
fragment pr on PullRequest {
  number title url isDraft updatedAt headRefName
  repository { nameWithOwner }
  author { login }
  reviewDecision
  latestReviews(first: 30) { nodes { state author { login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`

interface Review {
  state: string
  author: { login: string } | null
}

interface PrNode {
  number: number
  title: string
  url: string
  isDraft: boolean
  updatedAt: string
  headRefName?: string
  repository: { nameWithOwner: string }
  author: { login: string } | null
  reviewDecision: string | null
  latestReviews: { nodes: Review[] }
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] }
}

interface SearchResult {
  data?: {
    viewer: { login: string }
    mine: { nodes: PrNode[] }
    requested: { nodes: PrNode[] }
    reviewed: { nodes: PrNode[] }
  }
  errors?: { message: string }[]
}

/**
 * Lists your open pull requests through the gh CLI and its existing login (GitHub's GraphQL API, one request),
 * so Loom needs no GitHub sign-in of its own. Covers every repository the login sees.
 */
export class GitHubService {
  constructor(private readonly gh: GhRunner = (args) => runCommand('gh', args)) {}

  async pullRequests(): Promise<GitHubPullRequests> {
    try {
      const fields = Object.entries(SEARCHES).flatMap(([name, query]) => ['-f', `${name}=${query}`])
      const result = JSON.parse(await this.gh(['api', 'graphql', '-f', `query=${QUERY}`, ...fields])) as SearchResult
      if (!result.data) throw new Error(result.errors?.map((error) => error.message).join('; ') || 'GitHub returned no data')
      const { viewer, mine, requested, reviewed } = result.data
      return {
        state: 'ok',
        mine: prs(mine.nodes).map(toPullRequest),
        reviewing: mergeReviews(prs(requested.nodes), prs(reviewed.nodes), viewer.login),
      }
    } catch (error) {
      return unavailable(error)
    }
  }
}

/** Search results can hold nodes of other types as empty objects; keep the pull requests. */
function prs(nodes: PrNode[]): PrNode[] {
  return nodes.filter((node) => typeof node?.number === 'number')
}

/** Requested reviews first; a PR in both lists counts as requested (you were asked again). */
function mergeReviews(requested: PrNode[], reviewed: PrNode[], viewer: string): ReviewPullRequest[] {
  const seen = new Set(requested.map((pr) => pr.url))
  return [
    ...requested.map((pr) => ({ ...toPullRequest(pr), review: 'requested' as const })),
    ...reviewed.filter((pr) => !seen.has(pr.url)).map((pr) => ({ ...toPullRequest(pr), review: myReview(pr, viewer) })),
  ]
}

function myReview(pr: PrNode, viewer: string): ReviewPullRequest['review'] {
  const state = pr.latestReviews.nodes.find((review) => review.author?.login === viewer)?.state
  if (state === 'APPROVED') return 'approved'
  if (state === 'CHANGES_REQUESTED') return 'changes-requested'
  return 'commented'
}

function toPullRequest(node: PrNode): PullRequest {
  const by = (state: string) =>
    node.latestReviews.nodes.flatMap((review) => (review.state === state && review.author ? [review.author.login] : []))
  const approvedBy = by('APPROVED')
  const changesRequestedBy = by('CHANGES_REQUESTED')
  return {
    repo: node.repository.nameWithOwner,
    number: node.number,
    title: node.title,
    url: node.url,
    draft: node.isDraft,
    author: node.author?.login ?? '',
    updatedAt: node.updatedAt,
    branch: node.headRefName ?? null,
    reviewState: reviewState(node.reviewDecision, approvedBy, changesRequestedBy),
    approvedBy,
    changesRequestedBy,
    checks: checks(node.commits.nodes[0]?.commit.statusCheckRollup?.state),
  }
}

/** GitHub's decision when the repo requires reviews; otherwise (null) the reviews decide: any change request wins. */
function reviewState(decision: string | null, approvedBy: string[], changesBy: string[]): PullRequest['reviewState'] {
  if (decision === 'APPROVED') return 'approved'
  if (decision === 'CHANGES_REQUESTED') return 'changes-requested'
  if (decision === 'REVIEW_REQUIRED') return 'waiting'
  if (changesBy.length) return 'changes-requested'
  return approvedBy.length ? 'approved' : 'waiting'
}

function checks(state: string | undefined): PullRequest['checks'] {
  if (state === 'SUCCESS') return 'passing'
  if (state === 'FAILURE' || state === 'ERROR') return 'failing'
  if (state === 'PENDING' || state === 'EXPECTED') return 'running'
  return null
}

function unavailable(error: unknown): GitHubPullRequests {
  if (error instanceof CommandError && error.missing) {
    return { state: 'unavailable', reason: 'gh-missing', message: 'Install the GitHub CLI (gh) to see your pull requests.' }
  }
  const message = error instanceof Error ? error.message : String(error)
  // gh exits 4 when it needs a login.
  if ((error instanceof CommandError && error.exitCode === 4) || /gh auth login/.test(message)) {
    return { state: 'unavailable', reason: 'not-logged-in', message: 'Run "gh auth login" in a terminal, then refresh.' }
  }
  return { state: 'unavailable', reason: 'error', message }
}
