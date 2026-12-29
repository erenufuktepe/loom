import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import type { JiraCard, Job, PermissionRequest } from '@shared/models'
import { homeHeadline, homeJiraCards, homeSections, jobForCard, permissionSummary } from '../state/home'
import { hostLabel } from '../state/hosts'
import { withAgents } from '../state/agents'
import { jobLabel } from '../state/jobLabel'
import { homePullRequests } from '../state/prBadges'
import { projectColour } from '../state/projectColour'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { ConfirmButton } from './ConfirmButton'
import { Elapsed } from './Elapsed'
import { StandupPanel } from './StandupPanel'
import { WorkingIndicator } from './theme/WorkingIndicator'
import { WorkingBar } from './theme/WorkingBar'
import { rowDelay } from '../state/theme'

const REFRESH_MS = 3 * 60_000

/** Your day on one screen: what needs you, what's working and done, then Jira, pull requests and the standup. */
export function HomeView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const showNewJob = useLoom((s) => s.showNewJob)
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const generalProjects = useLoom((s) => s.generalProjects)
  // For the date and the last day's jobs; the timers tick by themselves.
  const now = useNow(true, 60_000)
  const sections = useMemo(
    () => homeSections(Object.values(jobs), new Set([...projects, ...generalProjects].map((project) => project.id)), now),
    [jobs, projects, generalProjects, now],
  )
  const attention = sections.needsYou.length + sections.failed.length

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <span className="home-date">{new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          <h1>{homeHeadline(sections.working.length, sections.needsYou.length)}</h1>
        </div>
        <span className="spacer" />
        <button onClick={() => showNewJob(null)} disabled={projects.length === 0} title="A job in one repo, set up first">
          Job in a repo…
        </button>
        <button className="primary" onClick={newGeneralChat}>
          New job
        </button>
      </header>

      {attention > 0 && (
        <HomeSection title="Needs you" count={attention} tone="attention">
          {sections.needsYou.map((job) => (
            <AskRows key={job.id} job={job} />
          ))}
          {sections.failed.map((job) => (
            <FailedRow key={job.id} job={job} />
          ))}
        </HomeSection>
      )}

      <div className="home-columns">
        <div className="home-column">
          <HomeSection title="Working" count={sections.working.length}>
            {sections.working.length === 0 && <p className="home-empty">No job is working right now.</p>}
            {sections.working.map((job, index) => (
              <WorkingRow key={job.id} job={job} index={index} />
            ))}
          </HomeSection>
          {sections.ready.length > 0 && (
            <HomeSection title="Ready to review" count={sections.ready.length}>
              {sections.ready.map((job) => (
                <ReadyRow key={job.id} job={job} />
              ))}
            </HomeSection>
          )}
        </div>
        <div className="home-column">
          <HomeJira />
          <HomePullRequests />
          <div className="home-card home-standup">
            <StandupPanel />
          </div>
        </div>
      </div>
    </div>
  )
}

function HomeSection(props: {
  title: string
  count?: number
  tone?: 'attention'
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className={`home-section${props.tone ? ` ${props.tone}` : ''}`}>
      <h2>
        {props.title}
        {props.count !== undefined && <span className="home-count">{props.count}</span>}
        {props.action && <span className="home-section-action">{props.action}</span>}
      </h2>
      {props.children}
    </section>
  )
}

/** A job's repo name and colour, for the small label rows carry. */
function useRepo(job: Job): { name: string; host: string; style: CSSProperties } {
  const project = useLoom((s) => projectById(s, job.projectId))
  const hosts = useLoom((s) => s.hosts)
  return {
    name: project?.name ?? '',
    host: hostLabel(hosts, project?.hostId ?? null),
    style: { '--repo-colour': projectColour(job.projectId) } as CSSProperties,
  }
}

/** One row per pending approval of the job, answered in place. */
function AskRows({ job }: { job: Job }) {
  const permissions = useLoom((s) => s.permissions)
  const requests = useMemo(() => Object.values(permissions).filter((request) => request.jobId === job.id), [permissions, job.id])
  if (requests.length === 0) return <AskRow job={job} request={null} />
  return (
    <>
      {requests.map((request) => (
        <AskRow key={request.id} job={job} request={request} />
      ))}
    </>
  )
}

function AskRow({ job, request }: { job: Job; request: PermissionRequest | null }) {
  const respond = useLoom((s) => s.respond)
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  return (
    <div className="home-row is-ask" role="alertdialog" aria-label={`${job.title}: allow ${request?.toolName ?? 'tool'}?`}>
      <span className="home-pulse" aria-hidden />
      <div className="home-row-text">
        <span className="home-row-meta">
          <strong>{job.title}</strong> · {repo.name} on {repo.host} · waiting <Elapsed since={job.updatedAt} />
        </span>
        {request && (
          <code className="home-command">
            {request.toolName} {permissionSummary(request)}
          </code>
        )}
      </div>
      <span className="home-ask-actions">
        {request && (
          <>
            <button className="primary" onClick={() => void respond(request.id, 'allow')}>
              Allow
            </button>
            <button onClick={() => void respond(request.id, 'allow-session')} title={`Allow ${request.toolName} for the rest of this job`}>
              For this job
            </button>
            <button onClick={() => void respond(request.id, 'deny')}>Deny</button>
          </>
        )}
        <button className="ghost" onClick={() => void openJob(job.id)}>
          Open ›
        </button>
      </span>
    </div>
  )
}

function FailedRow({ job }: { job: Job }) {
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  return (
    <div className="home-row is-failed">
      <span className="home-failed-dot" aria-hidden />
      <span className="home-row-meta">
        <strong>{job.title}</strong> · {repo.name} · failed {clock(job.updatedAt)}
      </span>
      <span className="spacer" />
      <button className="ghost" onClick={() => void openJob(job.id)}>
        Open ›
      </button>
    </div>
  )
}

function WorkingRow({ job, index }: { job: Job; index: number }) {
  const activity = useLoom((s) => s.activities[job.id])
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  const label = jobLabel(job, activity)
  const badge = <span className="home-repo-badge">{repo.name.slice(0, 2).toUpperCase()}</span>
  return (
    <button className="home-row is-job" onClick={() => void openJob(job.id)} style={repo.style}>
      {job.status === 'running' ? <WorkingIndicator width={72} height={38} fallback={badge} /> : badge}
      <span className="home-row-text">
        <span className="home-row-title">{job.title}</span>
        <span className={`home-activity${job.status === 'running' ? ' live' : ''}`}>
          {withAgents(label.line, agents)}
        </span>
      </span>
      <span className="home-row-side">{repo.host}</span>
      {job.status === 'running' && <WorkingBar delay={rowDelay(index)} />}
      <span className="home-timer">{job.turnStartedAt && <Elapsed since={job.turnStartedAt} />}</span>
    </button>
  )
}

function ReadyRow({ job }: { job: Job }) {
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  return (
    <button className="home-row is-job" onClick={() => void openJob(job.id)} style={repo.style}>
      <span className="home-done" aria-hidden>
        ✓
      </span>
      <span className="home-row-text">
        <span className="home-row-title">{job.title}</span>
        <span className="home-row-meta">
          {[repo.name, job.worktree?.branch, `finished ${clock(job.updatedAt)}`].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="home-row-action">Review</span>
    </button>
  )
}

function HomeJira() {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const connectJira = useLoom((s) => s.connectJira)
  const cancelJira = useLoom((s) => s.cancelJira)
  const selectJiraSite = useLoom((s) => s.selectJiraSite)
  const disconnectJira = useLoom((s) => s.disconnectJira)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const showBoard = useLoom((s) => s.showBoard)
  const connected = jira?.state === 'connected'

  useEffect(() => {
    if (!connected) return
    const timer = setInterval(() => void loadJiraCards(false), REFRESH_MS)
    return () => clearInterval(timer)
  }, [connected, loadJiraCards])

  if (!jira) return null
  let body: ReactNode
  if (jira.state === 'disconnected') {
    body = (
      <div className="home-card">
        <p className="home-empty">See your To do cards here and start jobs from them.</p>
        {jira.message && <p className="error-text">{jira.message}</p>}
        <button onClick={() => void connectJira()}>Connect Jira</button>
      </div>
    )
  } else if (jira.state === 'connecting') {
    body = (
      <div className="home-card">
        <p className="home-empty">Finish signing in to Atlassian in your browser…</p>
        <button className="ghost" onClick={() => void cancelJira()}>
          Cancel
        </button>
      </div>
    )
  } else if (jira.state === 'choose-site') {
    body = (
      <div className="home-card">
        <p className="home-empty">Which Jira site should Loom use?</p>
        {jira.sites.map((site) => (
          <button key={site.id} className="site" onClick={() => void selectJiraSite(site.id)}>
            <span>{site.name}</span>
            <span className="muted">{new URL(site.url).host}</span>
          </button>
        ))}
      </div>
    )
  } else if (cards.status === 'error') {
    body = <p className="home-empty error-text">{cards.message}</p>
  } else if (cards.status !== 'ready') {
    body = <p className="home-empty">Loading cards…</p>
  } else {
    const { todo, inProgress } = homeJiraCards(cards.cards)
    body = (
      <>
        {todo.length === 0 && <p className="home-empty">Nothing in To do.</p>}
        {todo.map((card) => (
          <CardRow key={card.key} card={card} />
        ))}
        {inProgress.length > 0 && <h3 className="home-subhead">In progress</h3>}
        {inProgress.map((card) => (
          <InProgressRow key={card.key} card={card} />
        ))}
      </>
    )
  }
  return (
    <HomeSection
      title="Jira · up next"
      action={
        connected && (
          <>
            <ConfirmButton
              label="Sign out"
              confirmLabel="Sign out of Jira?"
              title={`Sign out of Jira · ${jira.site.name}`}
              className="ghost small"
              onConfirm={disconnectJira}
            />
            <button className="ghost small" onClick={showBoard}>
              Board ›
            </button>
          </>
        )
      }
    >
      {body}
    </HomeSection>
  )
}

function CardRow({ card }: { card: JiraCard }) {
  const startWorking = useLoom((s) => s.startWorking)
  const startFromCard = useLoom((s) => s.startFromCard)
  const starting = useLoom((s) => Boolean(s.startingCards[card.key]))
  const error = useLoom((s) => s.cardErrors[card.key])
  return (
    <div className="home-row is-card">
      <a className="home-row-text" href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`}>
        <span className="home-card-key">
          {card.key} · {card.status}
        </span>
        <span className="home-row-title">{card.summary}</span>
        {error && <span className="error-text">{error}</span>}
      </a>
      <button className="ghost" onClick={() => startFromCard(card)} title="Choose the repo, branch and prompt first">
        Set up…
      </button>
      <button className="accent" onClick={() => void startWorking(card)} disabled={starting}>
        {starting ? 'Starting…' : 'Start working'}
      </button>
    </div>
  )
}

/** A card already in progress: back to its job when Loom has one, else set one up. */
function InProgressRow({ card }: { card: JiraCard }) {
  const jobs = useLoom((s) => s.jobs)
  const openJob = useLoom((s) => s.openJob)
  const startFromCard = useLoom((s) => s.startFromCard)
  const job = useMemo(() => jobForCard(Object.values(jobs), card.key), [jobs, card.key])
  return (
    <div className="home-row is-card">
      <a className="home-row-text" href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`}>
        <span className="home-card-key">
          {card.key} · {card.status}
        </span>
        <span className="home-row-title">{card.summary}</span>
      </a>
      {job ? (
        <button onClick={() => void openJob(job.id)}>Open job ›</button>
      ) : (
        <button className="ghost" onClick={() => startFromCard(card)} title="Choose the repo, branch and prompt first">
          Set up…
        </button>
      )}
    </div>
  )
}

function HomePullRequests() {
  const pullRequests = useLoom((s) => s.pullRequests)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)

  useEffect(() => {
    const timer = setInterval(() => void loadPullRequests(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadPullRequests])

  if (!pullRequests) return null
  if (pullRequests.state === 'unavailable') {
    return (
      <HomeSection title="Pull requests">
        <p className="home-empty">{pullRequests.message}</p>
      </HomeSection>
    )
  }
  const rows = homePullRequests(pullRequests.mine, pullRequests.reviewing, 6)
  return (
    <HomeSection title="Pull requests" count={pullRequests.mine.length + pullRequests.reviewing.length}>
      {rows.length === 0 && <p className="home-empty">No open pull requests.</p>}
      {rows.length > 0 && (
        <div className="home-list">
          {rows.map(({ pr, meta, badges }) => (
            <a key={pr.url} className="home-pr" href={pr.url} target="_blank" rel="noreferrer" title={`${pr.repo}#${pr.number}`}>
              <span className="home-row-text">
                <span className="home-row-title">{pr.title}</span>
                <span className="home-row-meta">
                  #{pr.number} · {meta}
                </span>
              </span>
              <span className="pr-badges">
                {badges.map((badge) => (
                  <span key={badge.label} className={`pr-badge ${badge.tone}`} title={badge.title}>
                    {badge.label}
                  </span>
                ))}
              </span>
            </a>
          ))}
        </div>
      )}
    </HomeSection>
  )
}

/** "14:05": when something happened today, in the user's own clock format. */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
