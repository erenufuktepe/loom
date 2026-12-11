import type { GitHubPullRequests, PullRequest, ReviewPullRequest } from '@shared/models'
import { CommandError, runCommand } from '../platform/runCommand'

/** Runs `gh` with the given arguments and resolves with stdout. */
export type GhRunner = (args: string[]) => Promise<string>

const FIELDS = 'number,title,url,repository,isDraft,updatedAt,author'
const LIMIT = '50'

interface SearchHit {
  number: number
  title: string
  url: string
  isDraft: boolean
  updatedAt: string
  repository: { nameWithOwner: string }
  author: { login: string } | null
}

/**
 * Lists your open pull requests through the gh CLI and its existing login,
 * so Loom needs no GitHub sign-in of its own. Covers every repository the login sees.
 */
export class GitHubService {
  constructor(private readonly gh: GhRunner = (args) => runCommand('gh', args)) {}

  async pullRequests(): Promise<GitHubPullRequests> {
    try {
      const [mine, requested, reviewed] = await Promise.all([
        this.search(['--author=@me']),
        // Not --review-requested: that also matches requests to teams you're on.
        this.search([], ['user-review-requested:@me']),
        this.search(['--reviewed-by=@me'], ['-author:@me']),
      ])
      return { state: 'ok', mine, reviewing: mergeReviews(requested, reviewed) }
    } catch (error) {
      return unavailable(error)
    }
  }

  /** `query` holds search qualifiers gh has no flag for; `--` keeps a leading `-` from reading as a flag. */
  private async search(flags: string[], query: string[] = []): Promise<PullRequest[]> {
    const args = ['search', 'prs', '--state=open', '--sort=updated', `--limit=${LIMIT}`, `--json=${FIELDS}`, ...flags]
    const output = await this.gh(query.length ? [...args, '--', ...query] : args)
    return (JSON.parse(output || '[]') as SearchHit[]).map(toPullRequest)
  }
}

/** Requested reviews first; a PR in both lists counts as requested (you were asked again). */
function mergeReviews(requested: PullRequest[], reviewed: PullRequest[]): ReviewPullRequest[] {
  const seen = new Set(requested.map((pr) => pr.url))
  return [
    ...requested.map((pr) => ({ ...pr, review: 'requested' as const })),
    ...reviewed.filter((pr) => !seen.has(pr.url)).map((pr) => ({ ...pr, review: 'reviewed' as const })),
  ]
}

function toPullRequest(hit: SearchHit): PullRequest {
  return {
    repo: hit.repository.nameWithOwner,
    number: hit.number,
    title: hit.title,
    url: hit.url,
    draft: hit.isDraft,
    author: hit.author?.login ?? '',
    updatedAt: hit.updatedAt,
  }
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
