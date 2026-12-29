import type { PullRequest, ReviewPullRequest } from '@shared/models'
import { timeAgo } from './timeAgo'

/** `bad` and `wait` ask something of you; the rest only informs. */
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
    requested: { label: 'Review requested', tone: 'wait' },
    approved: { label: 'You approved', tone: 'muted' },
    'changes-requested': { label: 'You requested changes', tone: 'muted' },
    commented: { label: 'You commented', tone: 'muted' },
  }
  // Its checks are the author's to fix.
  return [mine[pr.review], ...checksBadge(pr).map((badge): Badge => ({ ...badge, tone: 'muted' }))]
}

/** Passing checks are what you expect, so they get no badge. */
function checksBadge(pr: PullRequest): Badge[] {
  if (pr.checks === 'failing') return [{ label: 'Checks failing', tone: pr.draft ? 'muted' : 'bad' }]
  if (pr.checks === 'running') return [{ label: 'Checks running', tone: 'muted' }]
  return []
}

export interface HomePullRequest {
  pr: PullRequest
  meta: string
  badges: Badge[]
}

/** Home's one PR list, `limit` rows: what asks something of you first, then your approved ones, your others and the rest. */
export function homePullRequests(mine: PullRequest[], reviewing: ReviewPullRequest[], limit: number): HomePullRequest[] {
  const rows = [
    ...mine.map((pr) => ({ pr, meta: mineMeta(pr), badges: mineBadges(pr), rank: pr.reviewState === 'approved' && !pr.draft ? 2 : 3 })),
    ...reviewing.map((pr) => ({ pr, meta: reviewMeta(pr), badges: reviewBadges(pr), rank: pr.review === 'requested' ? 0 : 4 })),
  ]
  const rank = (row: (typeof rows)[number]) => (row.badges.some((badge) => badge.tone === 'bad') ? 1 : row.rank)
  return rows
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, limit)
    .map(({ pr, meta, badges }) => ({ pr, meta, badges }))
}
