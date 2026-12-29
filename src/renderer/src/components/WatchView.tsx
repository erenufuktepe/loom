import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { Job, PermissionRequest } from '@shared/models'
import { plainText } from '@shared/plainText'
import { composerKey } from '../state/composerKey'
import { EMPTY_DRAFT, sendDraft, useDrafts, watchDraftKey } from '../state/drafts'
import { permissionSummary } from '../state/home'
import { hostLabel } from '../state/hosts'
import { agentsLabel, crewFigures } from '../state/agents'
import { jobLabel } from '../state/jobLabel'
import { projectColour } from '../state/projectColour'
import { projectById, useLoom, visibleIds } from '../state/store'
import { tileLines, watchCandidates, watchedJobs } from '../state/watch'
import { StatusDot } from './StatusDot'
import { AgentCrew } from './theme/AgentCrew'
import { WorkingIndicator } from './theme/WorkingIndicator'

/** Several jobs side by side, live: pick up to four, answer their approvals and reply without leaving. */
export function WatchView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const picked = useLoom((s) => s.watched)
  const toggleWatch = useLoom((s) => s.toggleWatch)
  const candidates = useMemo(
    () => watchCandidates(Object.values(jobs), visibleIds({ projects, generalProjects })),
    [jobs, projects, generalProjects],
  )
  const tiles = useMemo(() => watchedJobs(picked, candidates, jobs), [picked, candidates, jobs])
  const shown = new Set(tiles.map((job) => job.id))
  // Picked jobs that dropped out of the candidates still get a chip, so they can be unpicked.
  const chips = [...candidates, ...tiles.filter((job) => !candidates.includes(job))]

  return (
    <section className="watch">
      <header className="watch-head">
        <h2>Watch</h2>
        <span className="muted">Pick up to four jobs</span>
        <div className="watch-chips">
          {chips.map((job) => (
            <WatchChip key={job.id} job={job} on={shown.has(job.id)} onToggle={() => toggleWatch(job.id)} />
          ))}
        </div>
      </header>
      {tiles.length === 0 ? (
        <p className="watch-empty muted">No jobs yet. Start one with New job.</p>
      ) : (
        <div className={`watch-grid count-${tiles.length}`}>
          {tiles.map((job) => (
            <WatchTile key={job.id} job={job} />
          ))}
        </div>
      )}
    </section>
  )
}

function WatchChip({ job, on, onToggle }: { job: Job; on: boolean; onToggle: () => void }) {
  return (
    <button className={`watch-chip${on ? ' on' : ''}`} onClick={onToggle} aria-pressed={on} title={job.title}>
      <span className="watch-swatch" style={{ background: projectColour(job.projectId) }} />
      <StatusDot status={job.status} />
      <span className="watch-chip-title">{job.title}</span>
    </button>
  )
}

function WatchTile({ job }: { job: Job }) {
  const project = useLoom((s) => projectById(s, job.projectId))
  const hosts = useLoom((s) => s.hosts)
  const activity = useLoom((s) => s.activities[job.id])
  const entries = useLoom((s) => s.transcripts[job.id])
  const streaming = useLoom((s) => s.streaming[job.id] ?? '')
  const allPermissions = useLoom((s) => s.permissions)
  const suggestion = useLoom((s) => s.suggestions[job.id])
  const asks = useMemo(() => Object.values(allPermissions).filter((request) => request.jobId === job.id), [allPermissions, job.id])
  const openJob = useLoom((s) => s.openJob)
  const send = useLoom((s) => s.send)
  const draftKey = watchDraftKey(job.id)
  const { text: reply, error } = useDrafts((s) => s.drafts[draftKey] ?? EMPTY_DRAFT)
  const setReply = (text: string) => useDrafts.getState().update(draftKey, () => ({ text }))
  const loading = useLoom((s) => s.loadingTranscripts[job.id] ?? false)
  const lines = useMemo(() => tileLines(entries ?? []), [entries])
  const writing = useMemo(() => plainText(streaming, { part: false }).trim(), [streaming])
  const label = jobLabel(job, activity)
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const crew = crewFigures(agents)
  const scroller = useRef<HTMLDivElement>(null)

  // New lines arrive at the bottom; the tile follows them.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, streaming])

  const submit = () => void sendDraft(draftKey, (text) => send(job.id, text))
  const suggesting = !reply && !!suggestion

  return (
    <section
      className={`watch-tile status-${job.status}`}
      style={{ '--repo': projectColour(job.projectId) } as CSSProperties}
      aria-label={job.title}
    >
      <header className="watch-tile-head">
        <span className="watch-swatch" />
        <span className="watch-tile-titles">
          <span className="watch-tile-title">{job.title}</span>
          <span className="watch-tile-meta">
            {[project?.name, job.worktree?.branch, hostLabel(hosts, project?.hostId ?? null)].filter(Boolean).join(' · ')}
          </span>
        </span>
        {agents > 0 && <span className="watch-agents">{agentsLabel(agents)}</span>}
        <span className={`watch-state status-${job.status}`} title={label.line}>
          {label.short}
        </span>
        <button className="ghost small" onClick={() => void openJob(job.id)}>
          Open
        </button>
      </header>
      <div className="watch-lines" ref={scroller}>
        {(!entries || loading) && <p className="muted">Loading…</p>}
        {entries && !loading && lines.length === 0 && !streaming && <p className="muted">Nothing yet.</p>}
        {lines.map((line) => (
          <div key={line.key} className={`watch-line ${line.kind}`}>
            {line.kind === 'you' ? `› ${line.text}` : line.text}
          </div>
        ))}
        {writing && <div className="watch-line say">{writing}</div>}
        {crew.figures > 0 && (
          <div className="watch-crew">
            <AgentCrew count={crew.figures} width={crew.figures * 46} height={40} />
            {crew.more > 0 && <span className="agent-more">+{crew.more}</span>}
          </div>
        )}
        {label.live &&
          (job.status === 'running' ? (
            <WorkingIndicator width={84} height={44} fallback={<div className="watch-caret" aria-hidden />} />
          ) : (
            <div className="watch-caret" aria-hidden />
          ))}
      </div>
      {asks.map((request) => (
        <TileAsk key={request.id} request={request} />
      ))}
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
      </form>
    </section>
  )
}

function TileAsk({ request }: { request: PermissionRequest }) {
  const respond = useLoom((s) => s.respond)
  return (
    <div className="watch-ask" role="group" aria-label={`Allow ${request.toolName}?`}>
      <span className="watch-ask-tool">{request.toolName}</span>
      <code title={permissionSummary(request)}>{permissionSummary(request)}</code>
      <button className="primary" onClick={() => void respond(request.id, 'allow')}>
        Allow
      </button>
      <button className="ghost" onClick={() => void respond(request.id, 'allow-session')} title="Allow for the rest of this job">
        For this job
      </button>
      <button className="ghost" onClick={() => void respond(request.id, 'deny')}>
        Deny
      </button>
    </div>
  )
}
