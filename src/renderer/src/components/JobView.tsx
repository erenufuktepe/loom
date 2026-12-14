import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'
import { shownChoices } from '../state/chatChoices'
import { formatDuration, jobLabel } from '../state/jobLabel'
import { pendingToolIds } from '../state/pendingToolIds'
import { followsBottom } from '../state/scroll'
import { useCostVisible, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { Composer } from './Composer'
import { BranchIcon, FolderOpenIcon } from './Icons'
import { PermissionCard } from './PermissionCard'
import { StatusDot } from './StatusDot'
import { StatusLine } from './StatusLine'
import { StoppedBanner } from './StoppedBanner'
import { TitleInput } from './TitleInput'

type ToolResult = Extract<TranscriptItem, { kind: 'tool-result' }>

export function JobView({ jobId }: { jobId: string }) {
  const job = useLoom((s) => s.jobs[jobId])
  const project = useLoom((s) => s.projects.find((p) => p.id === job?.projectId))
  const entries = useLoom((s) => s.transcripts[jobId])
  const streaming = useLoom((s) => s.streaming[jobId] ?? '')
  const allPermissions = useLoom((s) => s.permissions)
  const permissions = useMemo(
    () => Object.values(allPermissions).filter((request) => request.jobId === jobId),
    [allPermissions, jobId],
  )
  const costVisible = useCostVisible(project?.hostId ?? null)
  const activity = useLoom((s) => s.activities[jobId])
  const suggestion = useLoom((s) => s.suggestions[jobId])
  const openFolder = useLoom((s) => s.openFolder)
  const setSideView = useLoom((s) => s.setSideView)
  const send = useLoom((s) => s.send)
  const models = useLoom((s) => (job ? s.models[job.projectId] : undefined))
  const lastMode = useLoom((s) => s.chatChoices.mode)
  const pendingChoices = useLoom((s) => s.pendingChoices[jobId])
  const setJobChoices = useLoom((s) => s.setJobChoices)
  const renameJob = useLoom((s) => s.renameJob)
  // The job whose title is being edited; by id, so switching jobs never edits the next one.
  const [renaming, setRenaming] = useState<string | null>(null)
  const jiraSiteUrl = useLoom((s) => (s.jira?.state === 'connected' ? s.jira.site.url : null))
  const scroller = useRef<HTMLDivElement>(null)

  const count = entries?.length ?? 0
  // Set once the conversation has been shown at its latest message.
  const filled = useRef(false)
  useEffect(() => {
    const el = scroller.current
    if (!el || count === 0) return
    if (followsBottom(el, { firstFill: !filled.current })) el.scrollTop = el.scrollHeight
    filled.current = true
  }, [count, streaming, permissions.length])

  if (!job) return <div className="empty">This job no longer exists.</div>

  return (
    <section className="job-view">
      <header className="job-head">
        <StatusDot status={job.status} title={jobLabel(job, activity).line} />
        {renaming === jobId ? (
          <TitleInput
            key={jobId}
            className="head-title-input"
            title={job.title}
            onSave={(title) => void renameJob(jobId, title).catch(() => undefined)}
            onDone={() => setRenaming(null)}
          />
        ) : (
          <h2 title="Double-click to rename" onDoubleClick={() => setRenaming(jobId)}>
            {job.title}
          </h2>
        )}
        <span className="muted">{project?.name}</span>
        {job.jiraKey &&
          (jiraSiteUrl ? (
            <a className="card-key" href={`${jiraSiteUrl}/browse/${job.jiraKey}`} target="_blank" rel="noreferrer">
              {job.jiraKey} ↗
            </a>
          ) : (
            <span className="card-key">{job.jiraKey}</span>
          ))}
        {job.worktree && (
          <button className="branch" onClick={() => setSideView('scm')} title={`Worktree: ${job.worktree.root}. Show its changes.`}>
            <BranchIcon size={13} />
            {job.worktree.branch}
          </button>
        )}
        <span className="spacer" />
        {costVisible && <span className="muted">${job.costUsd.toFixed(2)}</span>}
        <button className="icon-button" onClick={() => void openFolder(jobId)} title="Open the job's folder">
          <FolderOpenIcon />
        </button>
      </header>
      {/* The next message reconnects by itself once the workspace runs. */}
      <StoppedBanner hostId={project?.hostId ?? null} />
      <div className="transcript" ref={scroller}>
        {entries ? <Transcript entries={entries} live={jobLabel(job, activity).live} /> : <p className="muted">Loading…</p>}
        {streaming && <div className="msg assistant streaming">{streaming}</div>}
        {permissions.map((request) => (
          <PermissionCard key={request.id} request={request} />
        ))}
      </div>
      <StatusLine jobId={jobId} />
      <Composer
        onSend={(text) => send(jobId, text)}
        placeholder="Reply to this job… (Enter to send, Shift+Enter for a new line)"
        suggestion={suggestion}
        choices={shownChoices(job, pendingChoices, lastMode)}
        models={models}
        onChoices={(patch) => setJobChoices(jobId, patch)}
      />
    </section>
  )
}

/** `live`: the job's turn is underway, so its tool calls without a result are still running. */
function Transcript({ entries, live }: { entries: TranscriptEntry[]; live: boolean }) {
  const results = useMemo(() => {
    const byToolUse = new Map<string, ToolResult>()
    for (const { item } of entries) if (item.kind === 'tool-result') byToolUse.set(item.toolUseId, item)
    return byToolUse
  }, [entries])
  const running = useMemo(() => (live ? pendingToolIds(entries) : new Set<string>()), [entries, live])

  return (
    <>
      {entries.map(({ seq, item }) => (
        <Item key={seq} item={item} results={results} running={running} />
      ))}
    </>
  )
}

function Item({ item, results, running }: { item: TranscriptItem; results: Map<string, ToolResult>; running: Set<string> }) {
  switch (item.kind) {
    case 'user':
      return <div className="msg user">{item.text}</div>
    case 'assistant':
      return <div className="msg assistant">{item.text}</div>
    case 'tool-use':
      return <ToolCall name={item.name} input={item.input} result={results.get(item.id)} running={running.has(item.id)} />
    case 'tool-result':
      return null
    case 'result':
      return (
        <div className={item.isError ? 'turn-end error' : 'turn-end'}>
          {item.isError ? 'Stopped' : 'Done'} · {(item.durationMs / 1000).toFixed(0)}s
        </div>
      )
    case 'error':
      return <pre className="msg error-text">{item.message}</pre>
  }
}

function ToolCall({ name, input, result, running }: { name: string; input: unknown; result?: ToolResult; running: boolean }) {
  const summary = toolSummary(input)
  // Rows mount as the call starts, so the mount time is when it started running.
  const [startedAt] = useState(() => Date.now())
  const now = useNow(running)
  return (
    <details className={result?.isError ? 'tool error' : 'tool'}>
      <summary>
        <span className="tool-mark" aria-hidden>
          ⏺
        </span>
        <span className="tool-name">{name}</span>
        <span className="tool-summary">{summary}</span>
        {running && <span className="tool-running">⎿ running… {formatDuration(now - startedAt)}</span>}
      </summary>
      <pre className="tool-io">{JSON.stringify(input, null, 2)}</pre>
      {result && (
        <pre className="tool-io">{result.text.length > 8000 ? `${result.text.slice(0, 8000)}\n…` : result.text}</pre>
      )}
    </details>
  )
}
