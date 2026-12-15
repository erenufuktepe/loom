import { useEffect, useState, type ReactNode } from 'react'
import type { PullRequest, ReviewPullRequest } from '@shared/models'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { ChevronIcon } from './Icons'

const REFRESH_MS = 3 * 60_000

/** Two sidebar sections: your open PRs, and open PRs you review. Data comes from the gh CLI. */
export function GitHubPanel() {
  const pullRequests = useLoom((s) => s.pullRequests)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)

  useEffect(() => {
    const timer = setInterval(() => void loadPullRequests(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadPullRequests])

  if (!pullRequests) return null
  if (pullRequests.state === 'unavailable') {
    return (
      <PrSection title="GitHub">
        <p className="panel-note error-text">{pullRequests.message}</p>
      </PrSection>
    )
  }
  return (
    <>
      <PrSection title="My PRs" count={pullRequests.mine.length}>
        <PrList prs={pullRequests.mine} empty="No open pull requests." meta={mineMeta} badges={mineBadges} />
      </PrSection>
      <PrSection title="To review" count={pullRequests.reviewing.length}>
        <PrList prs={pullRequests.reviewing} empty="Nothing waiting on your review." meta={reviewMeta} badges={reviewBadges} />
      </PrSection>
    </>
  )
}

function PrSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const busy = useLoom((s) => s.pullRequestsBusy)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)
  return (
    <section className="panel">
      <div className="section-head">
        <button className="section-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          {title}
          {count !== undefined && <span className="count">{count}</span>}
        </button>
        <button
          className="ghost small"
          onClick={() => void loadPullRequests()}
          disabled={busy}
          title="Refresh pull requests"
          aria-label={`Refresh ${title}`}
        >
          <span className={busy ? 'spin' : undefined}>↻</span>
        </button>
      </div>
      {open && children}
    </section>
  )
}

interface Badge {
  label: string
  tone: 'ok' | 'bad' | 'wait' | 'muted'
  title?: string
}

function PrList<T extends PullRequest>({
  prs,
  empty,
  meta,
  badges,
}: {
  prs: T[]
  empty: string
  meta: (pr: T) => string
  badges: (pr: T) => Badge[]
}) {
  if (prs.length === 0) return <p className="panel-note muted">{empty}</p>
  return (
    <ul className="card-list">
      {prs.map((pr) => (
        <li key={pr.url} className="card">
          <a
            className="card-body"
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            title={`Open ${pr.repo}#${pr.number} on GitHub · ${pr.title}`}
          >
            <span className="card-key">#{pr.number}</span>
            <span className="card-summary">{pr.title}</span>
            <span className="card-status">{meta(pr)}</span>
            <span className="pr-badges">
              {badges(pr).map((badge) => (
                <span key={badge.label} className={`pr-badge ${badge.tone}`} title={badge.title}>
                  {badge.label}
                </span>
              ))}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

const repoName = (pr: PullRequest) => pr.repo.split('/').pop() ?? pr.repo

function mineMeta(pr: PullRequest): string {
  return [repoName(pr), timeAgo(pr.updatedAt)].join(' · ')
}

function reviewMeta(pr: ReviewPullRequest): string {
  return [repoName(pr), pr.author && `@${pr.author}`, timeAgo(pr.updatedAt)].filter(Boolean).join(' · ')
}

const people = (verb: string, logins: string[]) => (logins.length ? `${verb} by ${logins.join(', ')}` : undefined)

/** Your PR: draft or its review state (hover: who), then its checks. */
function mineBadges(pr: PullRequest): Badge[] {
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
function reviewBadges(pr: ReviewPullRequest): Badge[] {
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
