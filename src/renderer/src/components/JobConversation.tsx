import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'
import { agentCards } from '../state/agents'
import { shownChoices } from '../state/chatChoices'
import { formatDuration, jobLabel } from '../state/jobLabel'
import { pendingToolIds } from '../state/pendingToolIds'
import { followsBottom } from '../state/scroll'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { AgentCard } from './AgentCard'
import { SentAttachments } from './Attachments'
import { Composer } from './Composer'
import { Markdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { StatusLine } from './StatusLine'
import { StoppedBanner } from './StoppedBanner'
import { TitleInput } from './TitleInput'

type ToolResult = Extract<TranscriptItem, { kind: 'tool-result' }>

const NONE: string[] = []

/** A job's title; a double click renames it. */
export function JobTitle({ jobId, title, tag }: { jobId: string; title: string; tag: 'h1' | 'h2' }) {
  const renameJob = useLoom((s) => s.renameJob)
  // The job whose title is being edited; by id, so switching jobs never edits the next one.
  const [renaming, setRenaming] = useState<string | null>(null)
  if (renaming === jobId) {
    return (
      <TitleInput
        key={jobId}
        className="head-title-input"
        title={title}
        onSave={(next) => void renameJob(jobId, next).catch(() => undefined)}
        onDone={() => setRenaming(null)}
      />
    )
  }
  const Tag = tag
  return (
    <Tag title="Double-click to rename" onDoubleClick={() => setRenaming(jobId)}>
      {title}
    </Tag>
  )
}

export function JiraChip({ jiraKey, siteUrl, label }: { jiraKey: string; siteUrl: string | null; label?: string }) {
  const text = label ?? jiraKey
  return siteUrl ? (
    <a className="card-key" href={`${siteUrl}/browse/${jiraKey}`} target="_blank" rel="noreferrer">
      {text} ↗
    </a>
  ) : (
    <span className="card-key">{text}</span>
  )
}

/** A job's conversation: the transcript, approvals, status line and composer. */
export function JobConversation({ jobId }: { jobId: string }) {
  const job = useLoom((s) => s.jobs[jobId])
  const project = useLoom((s) => projectById(s, job?.projectId))
  const entries = useLoom((s) => s.transcripts[jobId])
  const streaming = useLoom((s) => s.streaming[jobId] ?? '')
  const allPermissions = useLoom((s) => s.permissions)
  const permissions = useMemo(
    () => Object.values(allPermissions).filter((request) => request.jobId === jobId),
    [allPermissions, jobId],
  )
  const activity = useLoom((s) => s.activities[jobId])
  const agents = useLoom((s) => s.agents[jobId] ?? NONE)
  const suggestion = useLoom((s) => s.suggestions[jobId])
  const send = useLoom((s) => s.send)
  const models = useLoom((s) => (job ? s.models[job.projectId] : undefined))
  const lastMode = useLoom((s) => s.chatChoices.mode)
  const pendingChoices = useLoom((s) => s.pendingChoices[jobId])
  const setJobChoices = useLoom((s) => s.setJobChoices)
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

  if (!job) return null

  return (
    <>
      {/* The next message reconnects by itself once the workspace runs. */}
      <StoppedBanner hostId={project?.hostId ?? null} />
      <div className="transcript" ref={scroller}>
        {entries ? <Transcript jobId={jobId} entries={entries} live={jobLabel(job, activity).live} agents={agents} /> : <p className="muted">Loading…</p>}
        {streaming && (
          <div className="msg assistant markdown streaming">
            <Markdown text={streaming} />
          </div>
        )}
        {permissions.map((request) => (
          <PermissionCard key={request.id} request={request} />
        ))}
      </div>
      <StatusLine jobId={jobId} />
      <Composer
        onSend={(text, attachments) => send(jobId, text, attachments)}
        placeholder="Reply to this job… (Enter to send, Shift+Enter for a new line)"
        suggestion={suggestion}
        choices={shownChoices(job, pendingChoices, lastMode)}
        models={models}
        onChoices={(patch) => setJobChoices(jobId, patch)}
      />
    </>
  )
}

/**
 * `live`: the job's turn is underway, so its tool calls without a result are still running.
 * `agents`: its subagents still running; each turn's subagents show as one card.
 */
function Transcript({
  jobId,
  entries,
  live,
  agents,
}: {
  jobId: string
  entries: TranscriptEntry[]
  live: boolean
  agents: string[]
}) {
  const results = useMemo(() => {
    const byToolUse = new Map<string, ToolResult>()
    for (const { item } of entries) if (item.kind === 'tool-result') byToolUse.set(item.toolUseId, item)
    return byToolUse
  }, [entries])
  const running = useMemo(() => (live ? pendingToolIds(entries) : new Set<string>()), [entries, live])
  const { cards, hidden } = useMemo(() => agentCards(entries, new Set(agents)), [entries, agents])

  return (
    <>
      {entries.map(({ seq, item }) => {
        const card = cards.get(seq)
        if (card) return <AgentCard key={seq} runs={card} />
        if (hidden.has(seq)) return null
        return <Item key={seq} jobId={jobId} item={item} results={results} running={running} />
      })}
    </>
  )
}

function Item({
  jobId,
  item,
  results,
  running,
}: {
  jobId: string
  item: TranscriptItem
  results: Map<string, ToolResult>
  running: Set<string>
}) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg user">
          {item.attachments && <SentAttachments jobId={jobId} files={item.attachments} />}
          {item.text}
        </div>
      )
    case 'assistant':
      return (
        <div className="msg assistant markdown">
          <Markdown text={item.text} />
        </div>
      )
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
    case 'agent-step':
    case 'agent-end':
      return null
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
