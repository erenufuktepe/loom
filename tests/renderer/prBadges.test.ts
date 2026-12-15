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
    expect(mineBadges(pr(1, { draft: true, reviewState: 'approved', checks: 'failing' })).map((b) => b.label)).toEqual(['Draft', '✗ Checks'])
    expect(mineBadges(pr(1, { reviewState: 'approved', approvedBy: ['ann'] }))[0]).toMatchObject({ label: 'Approved', title: 'Approved by ann' })
  })

  it("shows your own status on a PR you review", () => {
    expect(reviewBadges(review(2, 'requested'))[0]?.label).toBe('Requested')
  })
})

describe('homePullRequests', () => {
  it('lists requested reviews, then your PRs, then other reviews, up to the limit', () => {
    const rows = homePullRequests([pr(10), pr(11)], [review(20, 'approved'), review(21, 'requested')], 4)
    expect(rows.map((row) => row.pr.number)).toEqual([21, 10, 11, 20])
    expect(homePullRequests([pr(10), pr(11)], [review(21, 'requested')], 2).map((row) => row.pr.number)).toEqual([21, 10])
  })
})
