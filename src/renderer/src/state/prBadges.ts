import type { PullRequest, ReviewPullRequest } from '@shared/models'
import { timeAgo } from './timeAgo'

export interface Badge {
  label: string
  tone: 'ok' | 'bad' | 'wait' | 'muted'
  title?: string
}

export const repoName = (pr: PullRequest) => pr.repo.split('/').pop() ?? pr.repo

export function mineMeta(pr: PullRequest): string {
  return [repoName(pr), timeAgo(pr.updatedAt)].join(' · ')
}

export function reviewMeta(pr: ReviewPullRequest): string {
  return [repoName(pr), pr.author && `@${pr.author}`, timeAgo(pr.updatedAt)].filter(Boolean).join(' · ')
}

const people = (verb: string, logins: string[]) => (logins.length ? `${verb} by ${logins.join(', ')}` : undefined)

/** Your PR: draft or its review state (hover: who), then its checks. */
export function mineBadges(pr: PullRequest): Badge[] {
  const review: Badge = pr.draft
    ? { label: 'Draft', tone: 'muted' }
    : pr.reviewState === 'approved'
      ? { label: 'Approved', tone: 'ok', title: people('Approved', pr.approvedBy) }
      : pr.reviewState === 'changes-requested'
        ? { label: 'Changes requested', tone: 'bad', title: people('Changes requested', pr.changesRequestedBy) }
        : { label: 'Review needed', tone: 'muted' }
  return [review, ...checksBadge(pr)]
}

/** A PR you review: your own status on it, then its checks. */
export function reviewBadges(pr: ReviewPullRequest): Badge[] {
  const mine: Record<ReviewPullRequest['review'], Badge> = {
    requested: { label: 'Requested', tone: 'wait', title: 'Your review is requested' },
    approved: { label: 'You approved', tone: 'ok' },
    'changes-requested': { label: 'You requested changes', tone: 'bad' },
    commented: { label: 'You commented', tone: 'muted' },
  }
  return [mine[pr.review], ...checksBadge(pr)]
}

function checksBadge(pr: PullRequest): Badge[] {
  if (pr.checks === 'passing') return [{ label: '✓ Checks', tone: 'ok', title: 'Checks passed' }]
  if (pr.checks === 'failing') return [{ label: '✗ Checks', tone: 'bad', title: 'Checks failed' }]
  if (pr.checks === 'running') return [{ label: '● Checks', tone: 'wait', title: 'Checks running' }]
  return []
}

export interface HomePullRequest {
  pr: PullRequest
  meta: string
  badges: Badge[]
}

/** Home's one PR list: reviews requested from you first, then your own PRs, then the rest you review; `limit` rows. */
export function homePullRequests(mine: PullRequest[], reviewing: ReviewPullRequest[], limit: number): HomePullRequest[] {
  const requested = reviewing.filter((pr) => pr.review === 'requested')
  const reviewed = reviewing.filter((pr) => pr.review !== 'requested')
  const review = (pr: ReviewPullRequest) => ({ pr, meta: reviewMeta(pr), badges: reviewBadges(pr) })
  return [
    ...requested.map(review),
    ...mine.map((pr) => ({ pr, meta: mineMeta(pr), badges: mineBadges(pr) })),
    ...reviewed.map(review),
  ].slice(0, limit)
}
