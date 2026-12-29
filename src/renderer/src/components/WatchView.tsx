import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Job, PermissionRequest } from '@shared/models'
import { plainText } from '@shared/plainText'
import { composerKey } from '../state/composerKey'
import { EMPTY_DRAFT, sendDraft, useDrafts, watchDraftKey } from '../state/drafts'
import { projectDisplayName } from '../state/history'
import { hostLabel } from '../state/hosts'
import { agentsLabel, crewFigures } from '../state/agents'
import { canRetry, jobLabel } from '../state/jobLabel'
import { projectColour } from '../state/projectColour'
import { projectById, useLoom, visibleIds } from '../state/store'
import {
  askDetails,
  keepPlaces,
  tileLines,
  watchCandidates,
  watchedJobs,
  WATCH_MAX,
  withoutAsked,
  type TileLine,
} from '../state/watch'
import { Elapsed } from './Elapsed'
import { ChevronIcon, CloseIcon, PlusIcon } from './Icons'
import { Menu, MenuItem } from './Menu'
import { EmptyState, PageHead } from './Page'
import { StatusDot } from './StatusDot'
import { AgentCrew } from './theme/AgentCrew'
import { WorkingIndicator } from './theme/WorkingIndicator'

/** Several jobs side by side, live: up to four, with their approvals answered and replies sent without leaving. */
export function WatchView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const picked = useLoom((s) => s.watched)
  const toggleWatch = useLoom((s) => s.toggleWatch)
  const autoWatch = useLoom((s) => s.autoWatch)
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const candidates = useMemo(
    () => watchCandidates(Object.values(jobs), visibleIds({ projects, generalProjects })),
    [jobs, projects, generalProjects],
  )
  const watched = watchedJobs(picked, candidates, jobs).map((job) => job.id)
  // Kept from the last render, so tiles stay where they are when a job's state changes.
  const [lastPlaces, setPlaces] = useState<string[]>([])
  const places = keepPlaces(lastPlaces, watched)
  if (places !== lastPlaces) setPlaces(places)
  const tiles = places.flatMap((id) => jobs[id] ?? [])
  const others = candidates.filter((job) => !places.includes(job.id))
  const yours = picked.some((id) => jobs[id])

  return (
    <section className="watch">
      <PageHead title="Watch" note={yours || tiles.length === 0 ? undefined : 'Jobs that need you, then the ones working'}>
        {yours && (
          <button className="ghost" onClick={autoWatch} title="Show the jobs that need you, then the ones working">
            Pick for me
          </button>
        )}
        {tiles.length > 0 && tiles.length < WATCH_MAX && others.length > 0 && (
          <Menu
            className="watch-add"
            button={
              <>
                <PlusIcon size={14} />
                Add a job
              </>
            }
          >
            <JobItems jobs={others} onPick={toggleWatch} />
          </Menu>
        )}
      </PageHead>
      {tiles.length === 0 ? (
        <EmptyState title="Nothing to watch yet" action={<button onClick={newGeneralChat}>New chat</button>}>
          Up to four jobs show here side by side, live. Answer their questions and reply without opening them.
        </EmptyState>
      ) : (
        <div className="watch-body">
          <div className={`watch-grid count-${tiles.length}`}>
            {tiles.map((job) => (
              <WatchTile key={job.id} job={job} others={others} alone={tiles.length === 1} roomy={tiles.length < 3} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function JobItems({ jobs, onPick }: { jobs: Job[]; onPick: (jobId: string) => void }) {
  return jobs.map((job) => <JobItem key={job.id} job={job} onPick={() => onPick(job.id)} />)
}

function JobItem({ job, onPick }: { job: Job; onPick: () => void }) {
  const project = useLoom((s) => projectById(s, job.projectId))
  return (
    <MenuItem onPick={onPick}>
      <StatusDot status={job.status} title={jobLabel(job, undefined).line} />
      <span className="watch-item-title">{job.title}</span>
      <span className="menu-note">{projectDisplayName(project)}</span>
    </MenuItem>
  )
}

function WatchTile({ job, others, alone, roomy }: { job: Job; others: Job[]; alone: boolean; roomy: boolean }) {
  const activity = useLoom((s) => s.activities[job.id])
  const entries = useLoom((s) => s.transcripts[job.id])
  const streaming = useLoom((s) => s.streaming[job.id] ?? '')
  const allPermissions = useLoom((s) => s.permissions)
  const asks = useMemo(() => Object.values(allPermissions).filter((request) => request.jobId === job.id), [allPermissions, job.id])
  const loading = useLoom((s) => s.loadingTranscripts[job.id] ?? false)
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const lines = useMemo(() => withoutAsked(tileLines(entries ?? [], roomy ? 24 : 12), asks), [entries, asks, roomy])
  const writing = useMemo(() => plainText(streaming, { part: false }).trim(), [streaming])
  const running = job.status === 'running'
  const onTool = running && !writing && activity?.phase === 'tool'
  const crew = crewFigures(agents)
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)

  // The tile follows new lines, unless you scrolled up to read.
  useEffect(() => {
    const el = scroller.current
    if (el && atEnd.current) el.scrollTop = el.scrollHeight
  }, [lines.length, streaming, loading])

  // It gets shorter when a question shows below it, or with the window.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <section
      className={`watch-tile status-${job.status}`}
      style={{ '--repo-colour': projectColour(job.projectId) } as CSSProperties}
      aria-label={job.title}
    >
      <TileHead job={job} others={others} alone={alone} />
      <div
        className="watch-lines"
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
      >
        {(!entries || loading) && <p className="muted">Loading the conversation…</p>}
        {entries && !loading && lines.length === 0 && !writing && <p className="muted">Nothing said yet.</p>}
        {lines.map((line, at) => (
          <Line key={line.key} line={line} now={onTool && line.kind === 'tool' && at === lines.length - 1} />
        ))}
        {writing && <div className={`watch-line say${running ? ' writing' : ''}`}>{writing}</div>}
        {crew.figures > 0 && (
          <div className="watch-crew">
            <AgentCrew count={crew.figures} width={crew.figures * 46} height={40} />
            {crew.more > 0 && <span className="agent-more">+{crew.more}</span>}
          </div>
        )}
        {running && (
          <WorkingIndicator
            width={84}
            height={44}
            fallback={!writing && !onTool && <div className="watch-line thinking">Thinking…</div>}
          />
        )}
      </div>
      {asks.map((request) => (
        <TileAsk key={request.id} request={request} />
      ))}
      <TileReply job={job} />
    </section>
  )
}

/** The job (a menu, to watch another one here), then its state and where it runs. */
function TileHead({ job, others, alone }: { job: Job; others: Job[]; alone: boolean }) {
  const project = useLoom((s) => projectById(s, job.projectId))
  const hosts = useLoom((s) => s.hosts)
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const openJob = useLoom((s) => s.openJob)
  const toggleWatch = useLoom((s) => s.toggleWatch)
  const swapWatch = useLoom((s) => s.swapWatch)
  const state = jobLabel(job, undefined).short
  // An approval waits since the job last changed; a turn runs since it began.
  const since = job.status === 'needs-approval' ? job.updatedAt : job.status === 'running' ? job.turnStartedAt : null
  return (
    <header className="watch-tile-head">
      <div className="watch-tile-titles">
        {others.length > 0 ? (
          <Menu
            className="watch-tile-title"
            title={`${job.title}\nWatch another job here`}
            button={
              <>
                <span>{job.title}</span>
                <ChevronIcon open size={14} />
              </>
            }
          >
            <JobItems jobs={others} onPick={(id) => swapWatch(job.id, id)} />
          </Menu>
        ) : (
          <span className="watch-tile-title" title={job.title}>
            <span>{job.title}</span>
          </span>
        )}
        <span className="watch-tile-meta" title={job.worktree?.branch}>
          {state && (
            <span className="watch-state">
              <StatusDot status={job.status} />
              <span>{state}</span>
              {since !== null && (
                <span className="watch-time">
                  <Elapsed since={since} />
                </span>
              )}
            </span>
          )}
          {agents > 0 && <span className="watch-agents">{agentsLabel(agents)}</span>}
          <span className="watch-where">
            <span className="watch-repo">{projectDisplayName(project)}</span>
            {project?.hostId && ` on ${hostLabel(hosts, project.hostId)}`}
          </span>
        </span>
      </div>
      <button className="ghost" onClick={() => void openJob(job.id)}>
        Open
      </button>
      {!alone && (
        <button
          className="icon-button"
          onClick={() => toggleWatch(job.id)}
          title="Stop watching"
          aria-label={`Stop watching ${job.title}`}
        >
          <CloseIcon size={14} />
        </button>
      )}
    </header>
  )
}

function Line({ line, now }: { line: TileLine; now: boolean }) {
  return (
    <div className={`watch-line ${line.kind}${now ? ' now' : ''}`} title={line.kind === 'tool' ? line.text : undefined}>
      {line.kind === 'tool' ? (
        <>
          {line.tool} <code>{line.text}</code>
        </>
      ) : (
        line.text
      )}
    </div>
  )
}

function TileReply({ job }: { job: Job }) {
  const send = useLoom((s) => s.send)
  const retry = useLoom((s) => s.retry)
  const openJob = useLoom((s) => s.openJob)
  const showWorkPane = useLoom((s) => s.showWorkPane)
  const toggleWorkPane = useLoom((s) => s.toggleWorkPane)
  const workPaneOpen = useLoom((s) => s.workPaneOpen)
  const suggestion = useLoom((s) => s.suggestions[job.id])
  const retryable = useLoom((s) => canRetry(job, s.transcripts[job.id]))
  const retrying = useLoom((s) => s.retrying[job.id] ?? false)
  const draftKey = watchDraftKey(job.id)
  const { text: reply, error } = useDrafts((s) => s.drafts[draftKey] ?? EMPTY_DRAFT)
  const setReply = (text: string) => useDrafts.getState().update(draftKey, () => ({ text }))
  const submit = () => void sendDraft(draftKey, (text) => send(job.id, text))
  const suggesting = !reply && !!suggestion
  const reviewable = job.status === 'idle' && job.lastOutcome === 'done' && job.worktree !== null

  return (
    <>
      {error && (
        <p className="watch-error error-text" role="alert">
          {error}
        </p>
      )}
      <form
        className="watch-reply"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <span className="watch-reply-box">
          <input
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            onKeyDown={(event) => {
              const action = composerKey(
                { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
                suggesting,
              )
              if (action) event.preventDefault()
              if (action === 'accept') setReply(suggestion ?? '')
              else if (action === 'send') submit()
            }}
            placeholder={suggesting ? suggestion : 'Reply…'}
            aria-label={`Reply to ${job.title}`}
          />
          {suggesting && <kbd title="Tab fills this in">Tab</kbd>}
        </span>
        {retryable && (
          <button type="button" onClick={() => void retry(job.id)} disabled={retrying} title="Send your last message again">
            Retry
          </button>
        )}
        {reviewable && (
          <button
            type="button"
            onClick={() => {
              void openJob(job.id)
              if (!workPaneOpen) toggleWorkPane()
              showWorkPane(job.id, 'changes')
            }}
          >
            Review changes
          </button>
        )}
      </form>
    </>
  )
}

function TileAsk({ request }: { request: PermissionRequest }) {
  const respond = useLoom((s) => s.respond)
  const { main, rest } = askDetails(request)
  const about = request.description ?? (typeof request.input.description === 'string' ? request.input.description : null)
  return (
    <div className="watch-ask" role="group" aria-label={`Allow ${request.toolName}?`}>
      <p className="watch-ask-head">
        <strong>{request.title ?? `Allow ${request.toolName}?`}</strong>
        {about && <span>{about}</span>}
      </p>
      {/* Focusable, so a long one can be scrolled by keyboard; apart, so a long command never hides its options. */}
      {[main, rest].map(
        (text, at) =>
          text && (
            <pre key={at} className="watch-ask-details" tabIndex={0} aria-label={at === 0 ? 'What it would do' : 'With'}>
              {text}
            </pre>
          ),
      )}
      <div className="watch-ask-actions">
        <button className="primary" onClick={() => void respond(request.id, 'allow')}>
          Allow
        </button>
        <button onClick={() => void respond(request.id, 'allow-session')} title={`Allow ${request.toolName} for the rest of this job`}>
          For this job
        </button>
        <button className="ghost" onClick={() => void respond(request.id, 'deny')}>
          Deny
        </button>
      </div>
    </div>
  )
}
