import { execFile } from 'node:child_process'
import type { GitHubPullRequests, PullRequest, ReviewPullRequest } from '@shared/models'
import { CommandError } from '../platform/runCommand'

/** Runs `gh` with the given arguments and resolves with stdout. */
export type GhRunner = (args: string[]) => Promise<string>

/** gh has no timeout of its own, and one stuck on a dead network would keep every later refresh waiting. */
const GH_TIMEOUT_MS = 30_000

/**
 * Runs `binary` (gh). gh fails when any part of an answer has an error (an organization that wants single sign-on, checks
 * the login can't read) but prints the rest, so an answer with data counts.
 */
export function runGh(args: string[], binary = 'gh', timeout = GH_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' as const }
    execFile(binary, args, options, (error, stdout, stderr) => {
      if (!error || hasData(stdout)) return resolve(stdout)
      if (error.code === 'ENOENT') return reject(new CommandError(`${binary} is not installed or not on PATH`, null, true))
      if (error.killed) return reject(new CommandError(`GitHub didn't answer in ${timeout / 1000} s.`, null))
      reject(new CommandError(stderr.trim() || error.message, typeof error.code === 'number' ? error.code : null))
    })
  })
}

function hasData(stdout: string): boolean {
  try {
    return Boolean((JSON.parse(stdout) as SearchResult | null)?.data?.viewer)
  } catch {
    return false
  }
}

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
  /** Null when the login can't read them. */
  latestReviews: { nodes: Review[] } | null
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] } | null
}

interface SearchResult {
  data?: {
    viewer: { login: string }
    mine: { nodes: PrNode[] } | null
    requested: { nodes: PrNode[] } | null
    reviewed: { nodes: PrNode[] } | null
  }
  errors?: { message: string }[]
}

/**
 * Lists your open pull requests through the gh CLI and its existing login (GitHub's GraphQL API, one request),
 * so Loom needs no GitHub sign-in of its own. Covers every repository the login sees.
 */
export class GitHubService {
  constructor(private readonly gh: GhRunner = (args) => runGh(args)) {}

  async pullRequests(): Promise<GitHubPullRequests> {
    try {
      const fields = Object.entries(SEARCHES).flatMap(([name, query]) => ['-f', `${name}=${query}`])
      const result = JSON.parse(await this.gh(['api', 'graphql', '-f', `query=${QUERY}`, ...fields])) as SearchResult
      if (!result.data) throw new Error(result.errors?.map((error) => error.message).join('; ') || 'GitHub returned no data')
      const { viewer, mine, requested, reviewed } = result.data
      return {
        state: 'ok',
        mine: prs(mine).map(toPullRequest),
        reviewing: mergeReviews(prs(requested), prs(reviewed), viewer.login),
      }
    } catch (error) {
      return unavailable(error)
    }
  }
}

/** Search results can hold nodes of other types as empty objects, and nulls for ones the login can't read. */
function prs(list: { nodes: PrNode[] } | null): PrNode[] {
  return (list?.nodes ?? []).filter((node) => typeof node?.number === 'number')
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
  const state = pr.latestReviews?.nodes.find((review) => review.author?.login === viewer)?.state
  if (state === 'APPROVED') return 'approved'
  if (state === 'CHANGES_REQUESTED') return 'changes-requested'
  return 'commented'
}

function toPullRequest(node: PrNode): PullRequest {
  const by = (state: string) =>
    (node.latestReviews?.nodes ?? []).flatMap((review) => (review.state === state && review.author ? [review.author.login] : []))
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
    checks: checks(node.commits?.nodes[0]?.commit.statusCheckRollup?.state),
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
