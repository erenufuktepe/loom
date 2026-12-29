import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import type { JiraCard, Job, PermissionRequest } from '@shared/models'
import { approvalText, homeHeadline, homeJiraCards, homeSections, jobForCard, whenText } from '../state/home'
import { projectDisplayName } from '../state/history'
import { hostLabel } from '../state/hosts'
import { withAgents } from '../state/agents'
import { jobLabel } from '../state/jobLabel'
import { homePullRequests } from '../state/prBadges'
import { projectColour } from '../state/projectColour'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { ConfirmButton } from './ConfirmButton'
import { Elapsed } from './Elapsed'
import { HomeOffers, HomeStart } from './HomeStart'
import { CheckIcon, PlayIcon } from './Icons'
import { PageHead } from './Page'
import { StandupPanel } from './StandupPanel'
import { StatusDot } from './StatusDot'
import { WorkingIndicator } from './theme/WorkingIndicator'
import { WorkingBar } from './theme/WorkingBar'
import { rowDelay } from '../state/theme'

const REFRESH_MS = 3 * 60_000
/** Finished jobs listed before "Show all". */
const READY_SHOWN = 6

/** Your day on one screen: what needs you, what's working and done, then Jira, pull requests and the standup. */
export function HomeView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const jiraOn = useLoom((s) => s.jira?.state === 'connected')
  const pullRequests = useLoom((s) => s.pullRequests)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)
  // For the date and the last day's jobs; the timers tick by themselves.
  const now = useNow(true, 60_000)
  const visible = useMemo(() => new Set([...projects, ...generalProjects].map((project) => project.id)), [projects, generalProjects])
  const sections = useMemo(() => homeSections(Object.values(jobs), visible, now), [jobs, visible, now])
  const fresh = useMemo(() => !Object.values(jobs).some((job) => visible.has(job.projectId)), [jobs, visible])
  const { needsYou, failed, working, ready } = sections
  const shownKeys = useMemo(
    () => new Set([...needsYou, ...failed, ...working, ...ready].flatMap((job) => job.jiraKey ?? [])),
    [needsYou, failed, working, ready],
  )

  // Also while GitHub isn't set up, so its section appears by itself after a login.
  useEffect(() => {
    const timer = setInterval(() => void loadPullRequests(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadPullRequests])

  // Not set up is an offer at the bottom instead, and the first run only shows a list with something in it.
  const pullRequestsOn =
    pullRequests?.state === 'ok'
      ? !fresh || pullRequests.mine.length + pullRequests.reviewing.length > 0
      : !fresh && pullRequests?.reason === 'error'
  const sides = Number(jiraOn) + Number(pullRequestsOn)
  const title = fresh ? (projects.length > 0 ? 'Start your first job' : 'Set up Loom') : homeHeadline(sections)
  const today = new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <div className="home">
      <PageHead title={title} note={fresh ? 'Run Claude Code in many repos at once, from one window.' : today} />

      {needsYou.length + failed.length > 0 && (
        <HomeSection title="Needs you" tone="attention">
          {needsYou.map((job) => (
            <AskRows key={job.id} job={job} />
          ))}
          {failed.length > 0 && (
            <div className="home-list">
              {failed.map((job) => (
                <FailedRow key={job.id} job={job} now={now} />
              ))}
            </div>
          )}
        </HomeSection>
      )}

      <div className={`home-columns sides-${sides}`}>
        <div className="home-column">
          {fresh && <HomeStart />}
          {working.length > 0 && (
            <HomeSection title="Working">
              <div className="home-list">
                {working.map((job, index) => (
                  <WorkingRow key={job.id} job={job} index={index} />
                ))}
              </div>
            </HomeSection>
          )}
          {ready.length > 0 && <ReadyList jobs={ready} now={now} />}
          {!fresh && working.length + ready.length === 0 && <NothingRecent />}
          <StandupPanel />
        </div>
        {sides > 0 && (
          <div className="home-side">
            {jiraOn && <HomeJira shownKeys={shownKeys} />}
            {pullRequestsOn && <HomePullRequests />}
          </div>
        )}
      </div>
      {!fresh && <HomeOffers />}
    </div>
  )
}

function HomeSection(props: { title: string; tone?: 'attention'; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`home-section${props.tone ? ` ${props.tone}` : ''}`}>
      <div className="home-section-head">
        <h2>{props.title}</h2>
        {props.action && <span className="home-section-action">{props.action}</span>}
      </div>
      {props.children}
    </section>
  )
}

function NothingRecent() {
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const showHistory = useLoom((s) => s.showHistory)
  return (
    <p className="home-note">
      No job has run in the last day.{' '}
      <button className="link" onClick={newGeneralChat}>
        Start a chat
      </button>{' '}
      or{' '}
      <button className="link" onClick={() => showHistory()}>
        go back to an earlier one
      </button>
      .
    </p>
  )
}

/** A job's repo, its colour, and its machine when that isn't this computer. */
function useRepo(job: Job): { name: string; host: string | null; style: CSSProperties } {
  const project = useLoom((s) => projectById(s, job.projectId))
  const hosts = useLoom((s) => s.hosts)
  return {
    name: projectDisplayName(project),
    host: project?.hostId ? hostLabel(hosts, project.hostId) : null,
    style: { '--repo-colour': projectColour(job.projectId) } as CSSProperties,
  }
}

/** One card per pending approval of the job, answered in place. */
function AskRows({ job }: { job: Job }) {
  const permissions = useLoom((s) => s.permissions)
  const requests = useMemo(() => Object.values(permissions).filter((request) => request.jobId === job.id), [permissions, job.id])
  if (requests.length === 0) return <AskCard job={job} request={null} />
  return (
    <>
      {requests.map((request) => (
        <AskCard key={request.id} job={job} request={request} />
      ))}
    </>
  )
}

function AskCard({ job, request }: { job: Job; request: PermissionRequest | null }) {
  const respond = useLoom((s) => s.respond)
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  const ask = request && approvalText(request)
  return (
    <div className="home-ask" role="alertdialog" aria-label={`${job.title}: allow ${request?.toolName ?? 'tool'}?`}>
      <div className="home-ask-text">
        <span className="home-ask-job">
          <strong>{job.title}</strong>
          <span className="home-meta">
            {[repo.name, repo.host].filter(Boolean).join(' on ')} · waiting <Elapsed since={job.updatedAt} />
          </span>
        </span>
        {ask && (
          <>
            <span className="home-ask-what">
              {ask.what}
              {ask.reason && <span className="home-meta"> · {ask.reason}</span>}
            </span>
            {ask.detail && (
              // Focusable, so a long command scrolls from the keyboard.
              <pre className="home-command" tabIndex={0} aria-label={ask.what}>
                {ask.detail}
              </pre>
            )}
          </>
        )}
      </div>
      <div className="home-ask-actions">
        {request && (
          <>
            <button className="primary" onClick={() => void respond(request.id, 'allow')}>
              Allow
            </button>
            <button onClick={() => void respond(request.id, 'allow-session')} title={`Allow ${request.toolName} for the rest of this job`}>
              Allow for this job
            </button>
            <button onClick={() => void respond(request.id, 'deny')}>Deny</button>
          </>
        )}
        <button className="ghost" onClick={() => void openJob(job.id)}>
          Open job
        </button>
      </div>
    </div>
  )
}

function FailedRow({ job, now }: { job: Job; now: number }) {
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  return (
    <button className="home-row" onClick={() => void openJob(job.id)}>
      <span className="home-mark">
        <StatusDot status="failed" title="Failed" />
      </span>
      <span className="home-row-title strong">{job.title}</span>
      <span className="home-meta">
        {repo.name} · failed {whenText(job.updatedAt, now)}
      </span>
    </button>
  )
}

function WorkingRow({ job, index }: { job: Job; index: number }) {
  const activity = useLoom((s) => s.activities[job.id])
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  const running = job.status === 'running'
  const line = withAgents(jobLabel(job, activity).line, agents)
  const dot = <StatusDot status={job.status} title={running ? 'Working' : 'Queued'} />
  return (
    <button className="home-row is-job" onClick={() => void openJob(job.id)} style={repo.style}>
      <span className="home-mark">{running ? <WorkingIndicator width={72} height={38} fallback={dot} /> : dot}</span>
      <span className="home-row-text">
        <span className="home-row-title strong">{job.title}</span>
        <span className="home-meta" title={line}>
          <span className="home-repo">{repo.name}</span>
          {repo.host && ` on ${repo.host}`} · {line}
        </span>
      </span>
      {running && <WorkingBar delay={rowDelay(index)} />}
      {running && job.turnStartedAt && (
        <span className="home-timer">
          <Elapsed since={job.turnStartedAt} />
        </span>
      )}
    </button>
  )
}

function ReadyList({ jobs, now }: { jobs: Job[]; now: number }) {
  const [all, setAll] = useState(false)
  const cut = !all && jobs.length > READY_SHOWN
  return (
    <HomeSection title="Ready to review">
      <div className="home-list">
        {(cut ? jobs.slice(0, READY_SHOWN) : jobs).map((job) => (
          <ReadyRow key={job.id} job={job} now={now} />
        ))}
      </div>
      {cut && (
        <button className="ghost small home-more" onClick={() => setAll(true)}>
          Show all {jobs.length}
        </button>
      )}
    </HomeSection>
  )
}

/** One you haven't opened since it finished stands out; the rest are quiet. */
function ReadyRow({ job, now }: { job: Job; now: number }) {
  const openJob = useLoom((s) => s.openJob)
  const repo = useRepo(job)
  return (
    <button className="home-row" onClick={() => void openJob(job.id)} title={job.worktree?.branch}>
      <span className="home-mark home-done">
        <CheckIcon size={14} />
      </span>
      <span className={`home-row-title${job.unread ? ' strong' : ''}`}>{job.title}</span>
      {job.unread && <span className="home-unread" role="img" title="Not opened yet" aria-label="Not opened yet" />}
      <span className="home-meta">
        {repo.name} · {whenText(job.updatedAt, now)}
      </span>
    </button>
  )
}

function HomeJira({ shownKeys }: { shownKeys: ReadonlySet<string> }) {
  const jira = useLoom((s) => s.jira)
  const cards = useLoom((s) => s.jiraCards)
  const disconnectJira = useLoom((s) => s.disconnectJira)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const showBoard = useLoom((s) => s.showBoard)

  useEffect(() => {
    const timer = setInterval(() => void loadJiraCards(false), REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadJiraCards])

  const { todo, inProgress, more } = homeJiraCards(cards.status === 'ready' ? cards.cards : [], shownKeys)
  let body: ReactNode
  if (cards.status === 'error') {
    body = <LoadProblem what="your Jira cards" message={cards.message} retry={() => void loadJiraCards(true)} />
  } else if (cards.status !== 'ready') {
    body = <p className="home-note">Loading cards…</p>
  } else if (todo.length + inProgress.length === 0) {
    body = <p className="home-note">No other open cards are assigned to you.</p>
  } else {
    body = (
      <div className="home-list">
        {inProgress.map((card) => (
          <InProgressRow key={card.key} card={card} />
        ))}
        {todo.map((card) => (
          <CardRow key={card.key} card={card} />
        ))}
      </div>
    )
  }
  return (
    <HomeSection
      title="Jira"
      action={
        <>
          <ConfirmButton
            label="Sign out"
            confirmLabel="Sign out of Jira?"
            title={jira?.state === 'connected' ? `Sign out of Jira · ${jira.site.name}` : 'Sign out of Jira'}
            onConfirm={disconnectJira}
          />
          <button className="ghost small" onClick={showBoard}>
            {more > 0 ? `${more} more on the Board` : 'Board'}
          </button>
        </>
      }
    >
      {body}
    </HomeSection>
  )
}

/** Why a list didn't load, without alarm: the rest of Home works. */
function LoadProblem({ what, message, retry }: { what: string; message: string; retry: () => void }) {
  return (
    <p className="home-note">
      Couldn't load {what}. {message}{' '}
      <button className="link" onClick={retry}>
        Try again
      </button>
    </p>
  )
}

/** A card's line: its key and summary open it in Jira; `children` are its actions, shown over the status on hover or focus. */
function CardLine(props: { card: JiraCard; hint?: ReactNode; starting?: boolean; error?: string; children: ReactNode }) {
  const { card, hint, starting, error, children } = props
  return (
    <div className="home-row is-card">
      <a className="home-card-link" href={card.url} target="_blank" rel="noreferrer" title={`Open ${card.key} in Jira`}>
        <span className="home-card-key">{card.key}</span>
        <span className="home-row-title">{card.summary}</span>
      </a>
      <span className="home-meta">
        {starting ? 'Starting…' : card.status}
        <span className="home-card-hint">{hint}</span>
      </span>
      <span className="home-row-actions">{children}</span>
      {error && <span className="home-row-error error-text">{error}</span>}
    </div>
  )
}

function CardRow({ card }: { card: JiraCard }) {
  const startWorking = useLoom((s) => s.startWorking)
  const starting = useLoom((s) => Boolean(s.startingCards[card.key]))
  const error = useLoom((s) => s.cardErrors[card.key])
  return (
    <CardLine card={card} error={error} starting={starting} hint={<PlayIcon size={13} />}>
      <SetUpButton card={card} />
      <button className="small" onClick={() => void startWorking(card)} disabled={starting} aria-label={`Start working on ${card.key}`}>
        {starting ? 'Starting…' : 'Start working'}
      </button>
    </CardLine>
  )
}

/** A card already in progress: back to its job when Loom has one, else set one up. */
function InProgressRow({ card }: { card: JiraCard }) {
  const jobs = useLoom((s) => s.jobs)
  const openJob = useLoom((s) => s.openJob)
  const job = useMemo(() => jobForCard(Object.values(jobs), card.key), [jobs, card.key])
  return (
    <CardLine card={card}>
      {job ? (
        <button className="small" onClick={() => void openJob(job.id)} aria-label={`Open the job for ${card.key}`}>
          Open job
        </button>
      ) : (
        <SetUpButton card={card} />
      )}
    </CardLine>
  )
}

function SetUpButton({ card }: { card: JiraCard }) {
  const startFromCard = useLoom((s) => s.startFromCard)
  return (
    <button
      className="ghost small"
      onClick={() => startFromCard(card)}
      title="Choose the repo, branch and prompt first"
      aria-label={`Set up a job for ${card.key}`}
    >
      Set up job…
    </button>
  )
}

function HomePullRequests() {
  const pullRequests = useLoom((s) => s.pullRequests)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)
  if (!pullRequests) return null
  if (pullRequests.state === 'unavailable') {
    return (
      <HomeSection title="Pull requests">
        <LoadProblem what="your pull requests" message={pullRequests.message} retry={() => void loadPullRequests()} />
      </HomeSection>
    )
  }
  const rows = homePullRequests(pullRequests.mine, pullRequests.reviewing, 6)
  const more = pullRequests.mine.length + pullRequests.reviewing.length - rows.length
  return (
    <HomeSection
      title="Pull requests"
      action={
        more > 0 && (
          <a className="home-section-link" href="https://github.com/pulls" target="_blank" rel="noreferrer">
            {more} more on GitHub
          </a>
        )
      }
    >
      {rows.length === 0 && <p className="home-note">None of yours are open, and none wait for your review.</p>}
      <div className="home-list">
        {rows.map(({ pr, meta, badges }) => (
          <a key={pr.url} className="home-row" href={pr.url} target="_blank" rel="noreferrer" title={`Open ${pr.repo}#${pr.number} on GitHub`}>
            <span className="home-row-text">
              <span className="home-row-title">{pr.title}</span>
              <span className="home-meta">
                #{pr.number} · {meta}
              </span>
            </span>
            <span className="home-pr-badges">
              {badges.map((badge) => (
                <span key={badge.label} className={`home-pr-badge ${badge.tone}`} title={badge.title}>
                  {badge.label}
                </span>
              ))}
            </span>
          </a>
        ))}
      </div>
    </HomeSection>
  )
}
