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
        <PrList prs={pullRequests.mine} empty="No open pull requests." meta={mineMeta} />
      </PrSection>
      <PrSection title="To review" count={pullRequests.reviewing.length}>
        <PrList prs={pullRequests.reviewing} empty="Nothing waiting on your review." meta={reviewMeta} />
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

function PrList<T extends PullRequest>({ prs, empty, meta }: { prs: T[]; empty: string; meta: (pr: T) => string }) {
  if (prs.length === 0) return <p className="panel-note muted">{empty}</p>
  return (
    <ul className="card-list">
      {prs.map((pr) => (
        <li key={pr.url} className="card">
          <div className="card-body" title={`${pr.repo}#${pr.number} · ${pr.title}`}>
            <span className="card-key">#{pr.number}</span>
            <span className="card-summary">{pr.title}</span>
            <span className="card-status">{meta(pr)}</span>
          </div>
          <a className="card-link reveal" href={pr.url} target="_blank" rel="noreferrer" title="Open on GitHub">
            ↗
          </a>
        </li>
      ))}
    </ul>
  )
}

const repoName = (pr: PullRequest) => pr.repo.split('/').pop() ?? pr.repo

function mineMeta(pr: PullRequest): string {
  return [repoName(pr), pr.draft && 'draft', timeAgo(pr.updatedAt)].filter(Boolean).join(' · ')
}

function reviewMeta(pr: ReviewPullRequest): string {
  const review = pr.review === 'requested' ? 'review requested' : 'reviewed'
  return [repoName(pr), pr.author && `@${pr.author}`, review, timeAgo(pr.updatedAt)].filter(Boolean).join(' · ')
}
