import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'
import { formatDuration, jobLabel } from '../state/jobLabel'
import { pendingToolIds } from '../state/pendingToolIds'
import { useCostVisible, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { ChangesView } from './ChangesView'
import { PermissionCard } from './PermissionCard'
import { StatusDot } from './StatusDot'
import { StatusLine } from './StatusLine'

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
  const costVisible = useCostVisible()
  const activity = useLoom((s) => s.activities[jobId])
  const stop = useLoom((s) => s.stop)
  const openFolder = useLoom((s) => s.openFolder)
  const loadChanges = useLoom((s) => s.loadChanges)
  const changedFiles = useLoom((s) => {
    const view = s.changes[jobId]
    return view?.status === 'ready' ? view.files.length : null
  })
  const [tab, setTab] = useState<'conversation' | 'changes'>('conversation')
  const jiraSiteUrl = useLoom((s) => (s.jira?.state === 'connected' ? s.jira.site.url : null))
  const scroller = useRef<HTMLDivElement>(null)

  const count = entries?.length ?? 0
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [count, streaming, permissions.length])

  if (!job) return <div className="empty">This job no longer exists.</div>

  return (
    <section className="job-view">
      <header className="job-head">
        <StatusDot status={job.status} title={jobLabel(job, activity).line} />
        <h2>{job.title}</h2>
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
          <span className="branch" title={`Worktree: ${job.worktree.root}`}>
            ⎇ {job.worktree.branch}
          </span>
        )}
        <span className="spacer" />
        <button className="ghost small" onClick={() => void openFolder(jobId)} title="Open the job's folder">
          Open folder
        </button>
        {costVisible && <span className="muted">${job.costUsd.toFixed(2)}</span>}
        {/* The conversation tab has Stop in its status line. */}
        {tab === 'changes' && jobLabel(job, activity).live && (
          <button onClick={() => void stop(jobId)} title="Interrupt this job">
            Stop
          </button>
        )}
      </header>
      {job.worktree && (
        <nav className="job-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'conversation'}
            className={tab === 'conversation' ? 'on' : ''}
            onClick={() => setTab('conversation')}
          >
            Conversation
          </button>
          <button
            role="tab"
            aria-selected={tab === 'changes'}
            className={tab === 'changes' ? 'on' : ''}
            onClick={() => {
              setTab('changes')
              void loadChanges(jobId)
            }}
          >
            Changes{changedFiles !== null ? ` (${changedFiles})` : ''}
          </button>
        </nav>
      )}
      {tab === 'changes' && job.worktree ? (
        <ChangesView jobId={jobId} />
      ) : (
        <>
          <div className="transcript" ref={scroller}>
            {entries ? <Transcript entries={entries} live={jobLabel(job, activity).live} /> : <p className="muted">Loading…</p>}
            {streaming && <div className="msg assistant streaming">{streaming}</div>}
            {permissions.map((request) => (
              <PermissionCard key={request.id} request={request} />
            ))}
          </div>
          <StatusLine jobId={jobId} />
          <Composer jobId={jobId} />
        </>
      )}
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


function Composer({ jobId }: { jobId: string }) {
  const [text, setText] = useState('')
  const send = useLoom((s) => s.send)

  const submit = () => {
    const message = text.trim()
    if (!message) return
    setText('')
    void send(jobId, message)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <div className="composer">
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Reply to this job… (Enter to send, Shift+Enter for a new line)"
        rows={3}
      />
      <button className="primary" onClick={submit} disabled={!text.trim()}>
        Send
      </button>
    </div>
  )
}
