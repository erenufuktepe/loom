import type { GitHubPullRequests, PullRequest, ReviewPullRequest, StandupPullRequest } from '@shared/models'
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

  /**
   * The PRs you merged, opened and reviewed since `since` (any state), for the standup. An opened PR that also merged
   * is listed once, as merged. Reviewed is approximate: PRs you reviewed that changed since then.
   */
  async activity(since: Date): Promise<{ pullRequests: StandupPullRequest[]; note: string | null }> {
    const date = localDate(since)
    try {
      const [merged, opened, reviewed] = await Promise.all([
        this.searchHits(['--author=@me', `--merged-at=>=${date}`], [], false),
        this.searchHits(['--author=@me', `--created=>=${date}`], [], false),
        this.searchHits(['--reviewed-by=@me', `--updated=>=${date}`], ['-author:@me'], false),
      ])
      const mergedUrls = new Set(merged.map((hit) => hit.url))
      const tag = (hits: SearchHit[], event: StandupPullRequest['event']) =>
        hits.map((hit) => ({ repo: hit.repository.nameWithOwner, number: hit.number, title: hit.title, url: hit.url, event }))
      return {
        pullRequests: [
          ...tag(merged, 'merged'),
          ...tag(opened.filter((hit) => !mergedUrls.has(hit.url)), 'opened'),
          ...tag(reviewed, 'reviewed'),
        ],
        note: null,
      }
    } catch (error) {
      const result = unavailable(error)
      return { pullRequests: [], note: result.state === 'unavailable' ? result.message : null }
    }
  }

  private async search(flags: string[], query: string[] = []): Promise<PullRequest[]> {
    return (await this.searchHits(flags, query, true)).map(toPullRequest)
  }

  /** `query` holds search qualifiers gh has no flag for; `--` keeps a leading `-` from reading as a flag. */
  private async searchHits(flags: string[], query: string[], openOnly: boolean): Promise<SearchHit[]> {
    const state = openOnly ? ['--state=open'] : []
    const args = ['search', 'prs', ...state, '--sort=updated', `--limit=${LIMIT}`, `--json=${FIELDS}`, ...flags]
    const output = await this.gh(query.length ? [...args, '--', ...query] : args)
    return JSON.parse(output || '[]') as SearchHit[]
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

/** `YYYY-MM-DD` in local time, as gh's date qualifiers take it. */
function localDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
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
