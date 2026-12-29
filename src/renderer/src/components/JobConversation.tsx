import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'
import { agentCards } from '../state/agents'
import { shownChoices } from '../state/chatChoices'
import { formatDuration, jobLabel } from '../state/jobLabel'
import { pendingToolIds } from '../state/pendingToolIds'
import { useFind } from '../state/find'
import { followsAfterScroll } from '../state/scroll'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { AgentCard } from './AgentCard'
import { SentAttachments } from './Attachments'
import { Composer } from './Composer'
import { CopyButton } from './CopyButton'
import { FindBar } from './FindBar'
import { Markdown, StreamingMarkdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { StatusLine } from './StatusLine'
import { StoppedBanner } from './StoppedBanner'
import { TitleInput } from './TitleInput'

type ToolResult = Extract<TranscriptItem, { kind: 'tool-result' }>

const NONE: string[] = []

/** Entries an opened conversation shows at once; the earlier ones render in the background right after. */
const FIRST_ENTRIES = 60
/** Entries per block: a new one only touches the last block. */
const BLOCK_ENTRIES = 50
/** Rows at the end always laid out, more than fill a screen: scrolling to the end needs their real height. */
const LAID_OUT_ROWS = 60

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
        onSave={(next) => void renameJob(jobId, next)}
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
  const loading = useLoom((s) => s.loadingTranscripts[jobId] ?? false)
  const jobFocus = useLoom((s) => s.jobFocus)
  const finding = useFind((s) => s.jobId === jobId)
  const scroller = useRef<HTMLDivElement>(null)

  const count = entries?.length ?? 0
  // False for the first render with entries, true in a background one that follows.
  const whole = useDeferredValue(count > 0, false)
  // An opened chat starts at the end; reading older messages isn't interrupted by new ones.
  const following = useRef(true)
  const lastTop = useRef(0)
  const follow = useCallback(() => {
    const el = scroller.current
    if (!el || !following.current) return
    el.scrollTop = el.scrollHeight
    lastTop.current = el.scrollTop
  }, [])
  // A match that shows without scrolling must stay in view too while a reply is being written.
  const stopFollowing = useCallback(() => {
    following.current = false
  }, [])
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const note = () => {
      following.current = followsAfterScroll(el, lastTop.current)
      lastTop.current = el.scrollTop
    }
    // Opening a tool call's output moves the end away without scrolling (`toggle` doesn't bubble, so capture it).
    el.addEventListener('scroll', note, { passive: true })
    el.addEventListener('toggle', note, true)
    return () => {
      el.removeEventListener('scroll', note)
      el.removeEventListener('toggle', note, true)
    }
  }, [])
  useLayoutEffect(follow, [follow, count, whole, permissions.length])

  if (!job) return null

  return (
    <>
      {/* The next message reconnects by itself once the workspace runs. */}
      <StoppedBanner hostId={project?.hostId ?? null} />
      {finding && <FindBar jobId={jobId} scroller={scroller} onReveal={stopFollowing} />}
      <div className="transcript" ref={scroller}>
        {loading && <p className="muted loading-note">Loading…</p>}
        {entries && (
          <Transcript jobId={jobId} entries={entries} whole={whole} live={jobLabel(job, activity).live} agents={agents} />
        )}
        <StreamingReply jobId={jobId} onGrow={follow} />
        {permissions.map((request) => (
          <PermissionCard key={request.id} request={request} />
        ))}
      </div>
      <StatusLine jobId={jobId} />
      <Composer
        onSend={(text, attachments) => send(jobId, text, attachments)}
        placeholder="Reply to this job… (Enter to send, Shift+Enter for a new line)"
        suggestion={suggestion}
        focusKey={jobFocus}
        choices={shownChoices(job, pendingChoices, lastMode)}
        models={models}
        onChoices={(patch) => setJobChoices(jobId, patch)}
      />
    </>
  )
}

/** The reply being written. On its own, so a new word renders this and nothing else. */
function StreamingReply({ jobId, onGrow }: { jobId: string; onGrow: () => void }) {
  const text = useLoom((s) => s.streaming[jobId] ?? '')
  useLayoutEffect(onGrow, [onGrow, text])
  if (!text) return null
  return (
    <div className="msg assistant markdown streaming">
      <StreamingMarkdown text={text} />
    </div>
  )
}

/**
 * `whole`: false shows only the latest entries.
 * `live`: the job's turn is underway, so its tool calls without a result are still running.
 * `agents`: its subagents still running; each turn's subagents show as one card.
 */
const Transcript = memo(function Transcript({
  jobId,
  entries,
  whole,
  live,
  agents,
}: {
  jobId: string
  entries: TranscriptEntry[]
  whole: boolean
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

  const blocks: { start: number; rows: ReactNode[] }[] = []
  const first = whole ? 0 : Math.max(0, entries.length - FIRST_ENTRIES)
  // Cut at fixed places, so a block keeps its rows as entries are added.
  for (let start = first - (first % BLOCK_ENTRIES); start < entries.length; start += BLOCK_ENTRIES) {
    const rows = entries.slice(start, start + BLOCK_ENTRIES).map(({ seq, item }) => {
      const card = cards.get(seq)
      if (card) return <AgentCard key={seq} runs={card} />
      if (hidden.has(seq) || item.kind === 'tool-result') return null
      if (item.kind !== 'tool-use') return <Item key={seq} jobId={jobId} seq={seq} item={item} />
      return <Item key={seq} jobId={jobId} seq={seq} item={item} result={results.get(item.id)} running={running.has(item.id)} />
    })
    blocks.push({ start, rows })
  }
  let below = 0
  const older = new Set<number>()
  for (const { start, rows } of blocks.toReversed()) {
    if (below >= LAID_OUT_ROWS) older.add(start)
    below += rows.filter(Boolean).length
  }
  return blocks.map(({ start, rows }) => (
    <div key={start} className={older.has(start) ? 'transcript-block older' : 'transcript-block'}>
      {rows}
    </div>
  ))
})

const Item = memo(function Item({
  jobId,
  seq,
  item,
  result,
  running = false,
}: {
  jobId: string
  seq: number
  item: TranscriptItem
  /** Of a tool call. */
  result?: ToolResult
  running?: boolean
}) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg user" data-seq={seq}>
          {item.attachments && <SentAttachments jobId={jobId} files={item.attachments} />}
          {item.text}
        </div>
      )
    case 'assistant':
      return (
        <div className="msg assistant" data-seq={seq}>
          <div className="markdown">
            <Markdown text={item.text} />
          </div>
          <div className="copy-reply">
            <CopyButton label="Copy reply" text={() => item.text} />
          </div>
        </div>
      )
    case 'tool-use':
      return <ToolCall name={item.name} input={item.input} result={result} running={running} />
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
})

function ToolCall({ name, input, result, running }: { name: string; input: unknown; result?: ToolResult; running: boolean }) {
  const summary = toolSummary(input)
  // Rows mount as the call starts, so the mount time is when it started running.
  const [startedAt] = useState(() => Date.now())
  const now = useNow(running)
  // Input and output are only rendered once you open the row: most never are, and outputs are long.
  const [opened, setOpened] = useState(false)
  return (
    <details className={result?.isError ? 'tool error' : 'tool'}>
      <summary onClick={() => setOpened(true)}>
        <span className="tool-mark" aria-hidden>
          ⏺
        </span>
        <span className="tool-name">{name}</span>
        <span className="tool-summary">{summary}</span>
        {running && <span className="tool-running">⎿ running… {formatDuration(now - startedAt)}</span>}
      </summary>
      {opened && <pre className="tool-io">{JSON.stringify(input, null, 2)}</pre>}
      {opened && result && (
        <pre className="tool-io">{result.text.length > 8000 ? `${result.text.slice(0, 8000)}\n…` : result.text}</pre>
      )}
    </details>
  )
}
