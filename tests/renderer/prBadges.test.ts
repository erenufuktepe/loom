import { describe, expect, it } from 'vitest'
import type { PullRequest, ReviewPullRequest } from '@shared/models'
import { homePullRequests, mineBadges, reviewBadges } from '../../src/renderer/src/state/prBadges'

const pr = (number: number, patch: Partial<PullRequest> = {}): PullRequest => ({
  repo: 'me/loom',
  number,
  title: `PR ${number}`,
  url: `https://example.test/${number}`,
  draft: false,
  author: 'me',
  updatedAt: '2026-12-15T10:00:00Z',
  branch: null,
  reviewState: 'waiting',
  approvedBy: [],
  changesRequestedBy: [],
  checks: null,
  ...patch,
})
const review = (number: number, state: ReviewPullRequest['review']): ReviewPullRequest => ({ ...pr(number), author: 'them', review: state })

describe('PR badges', () => {
  it('shows draft before the review state, then checks', () => {
    expect(mineBadges(pr(1, { draft: true, reviewState: 'approved', checks: 'failing' })).map((b) => b.label)).toEqual(['Draft', 'Checks failing'])
    expect(mineBadges(pr(1, { reviewState: 'approved', approvedBy: ['ann'] }))[0]).toMatchObject({ label: 'Approved', title: 'Approved by ann' })
  })

  it("shows your own status on a PR you review", () => {
    expect(reviewBadges(review(2, 'requested'))[0]?.label).toBe('Review requested')
  })
})

describe('homePullRequests', () => {
  it('lists what asks something of you first, up to the limit', () => {
    const mine = [
      pr(10),
      pr(11, { reviewState: 'approved' }),
      pr(12, { checks: 'failing' }),
      pr(13, { reviewState: 'changes-requested' }),
      pr(14, { draft: true, checks: 'failing' }),
    ]
    const rows = homePullRequests(mine, [review(20, 'approved'), review(21, 'requested')], 9)
    expect(rows.map((row) => row.pr.number)).toEqual([21, 12, 13, 11, 10, 14, 20])
    expect(homePullRequests(mine, [review(21, 'requested')], 2)).toHaveLength(2)
  })

  it("doesn't alarm you about checks that aren't yours, or that pass", () => {
    const [row] = homePullRequests([], [{ ...review(20, 'commented'), checks: 'failing' }], 1)
    expect(row!.badges.map((badge) => badge.tone)).toEqual(['muted', 'muted'])
    expect(mineBadges(pr(1, { checks: 'passing' }))).toHaveLength(1)
  })
})
