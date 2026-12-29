import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import type { PermissionRequest, TranscriptEntry, TranscriptItem } from '@shared/models'
import { agentCards } from '../state/agents'
import { shownChoices } from '../state/chatChoices'
import { formatDuration, jobLabel } from '../state/jobLabel'
import { pendingToolIds } from '../state/pendingToolIds'
import { useFind } from '../state/find'
import { followsAfterScroll } from '../state/scroll'
import { projectById, useLoom } from '../state/store'
import { jobFolder } from '../state/toolView'
import { conversationRows, toStep, type ConversationRow, type ToolResult } from '../state/toolSteps'
import { AgentCard } from './AgentCard'
import { SentAttachments } from './Attachments'
import { Composer } from './Composer'
import { CopyButton } from './CopyButton'
import { FindBar } from './FindBar'
import { CheckIcon, ExternalIcon } from './Icons'
import { Markdown, StreamingMarkdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { StatusLine } from './StatusLine'
import { StepRun } from './StepRun'
import { StoppedBanner } from './StoppedBanner'
import { TitleInput } from './TitleInput'

const NONE: string[] = []

/** Entries an opened conversation shows at once; the earlier ones render in the background right after. */
const FIRST_ENTRIES = 60
/** Entries per block: a new one only touches the last block. */
const BLOCK_ENTRIES = 50
/** Rows at the end always laid out, more than fill a screen: scrolling to the end needs their real height. */
const LAID_OUT_ROWS = 60

/** A job's title; a double click renames it, and so does the header's menu. */
export function JobTitle({
  jobId,
  title,
  renaming,
  onRename,
}: {
  jobId: string
  title: string
  renaming: boolean
  onRename(renaming: boolean): void
}) {
  const renameJob = useLoom((s) => s.renameJob)
  if (renaming) {
    return (
      <TitleInput
        key={jobId}
        className="head-title-input"
        title={title}
        onSave={(next) => void renameJob(jobId, next)}
        onDone={() => onRename(false)}
      />
    )
  }
  return (
    <h1 title={`${title}\nDouble-click to rename`} onDoubleClick={() => onRename(true)}>
      {title}
    </h1>
  )
}

export function JiraChip({ jiraKey, siteUrl, label }: { jiraKey: string; siteUrl: string | null; label?: string }) {
  const text = label ?? jiraKey
  return siteUrl ? (
    <a className="card-key" href={`${siteUrl}/browse/${jiraKey}`} target="_blank" rel="noreferrer">
      {text}
      <ExternalIcon size={12} />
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
  const root = jobFolder(job, project)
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
  // The message box grows as you type and the line above it comes and goes, both over the end of the conversation.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const resized = new ResizeObserver(follow)
    resized.observe(el)
    return () => resized.disconnect()
  }, [follow])

  const asking = permissions.length > 0
  const toApproval = useCallback(() => scroller.current?.querySelector<HTMLElement>('.permission')?.focus(), [])

  if (!job) return null

  return (
    <>
      {/* The next message reconnects by itself once the workspace runs. */}
      <StoppedBanner hostId={project?.hostId ?? null} />
      {finding && <FindBar jobId={jobId} scroller={scroller} onReveal={stopFollowing} />}
      <div className="transcript" ref={scroller}>
        {loading && <p className="muted loading-note">Loading…</p>}
        {entries && (
          <Transcript
            jobId={jobId}
            entries={entries}
            whole={whole}
            live={jobLabel(job, activity).live}
            agents={agents}
            permissions={permissions}
            root={root}
          />
        )}
        <StreamingReply jobId={jobId} onGrow={follow} />
        {permissions.map((request) => (
          <PermissionCard key={request.id} request={request} root={root} />
        ))}
      </div>
      <StatusLine jobId={jobId} />
      <Composer
        onSend={(text, attachments) => send(jobId, text, attachments)}
        placeholder={asking ? 'Reply, or press Up to answer above' : 'Reply to this job'}
        suggestion={asking ? undefined : suggestion}
        onAnswer={asking ? toApproval : undefined}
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
 * `permissions`: what waits for your answer; those tool calls show only in their approval.
 */
const Transcript = memo(function Transcript({
  jobId,
  entries,
  whole,
  live,
  agents,
  permissions,
  root,
}: {
  jobId: string
  entries: TranscriptEntry[]
  whole: boolean
  live: boolean
  agents: string[]
  permissions: PermissionRequest[]
  /** The job's folder: paths in it show from there. */
  root: string | null
}) {
  const results = useMemo(() => {
    const byToolUse = new Map<string, ToolResult>()
    for (const { item } of entries) if (item.kind === 'tool-result') byToolUse.set(item.toolUseId, item)
    return byToolUse
  }, [entries])
  const running = useMemo(() => (live ? pendingToolIds(entries) : new Set<string>()), [entries, live])
  const rows = useMemo(() => {
    const asked = new Set(permissions.flatMap(({ toolUseId }) => toolUseId ?? []))
    return conversationRows(entries, agentCards(entries, new Set(agents)), asked)
  }, [entries, agents, permissions])

  const draw = (row: ConversationRow): ReactNode => {
    switch (row.kind) {
      case 'agents':
        return <AgentCard key={row.seq} runs={row.runs} />
      case 'steps':
        return (
          <StepRun
            key={row.seq}
            steps={row.uses.map((use) => toStep(use, results.get(use.id), running.has(use.id)))}
            root={root}
          />
        )
      case 'item':
        // How the last turn ended badly is the status line's to say.
        if (row.item.kind === 'result' && row.item.isError && row.last === entries.length - 1) return null
        return <Item key={row.seq} jobId={jobId} seq={row.seq} item={row.item} />
    }
  }

  const blocks: { start: number; rows: ReactNode[] }[] = []
  const first = whole ? 0 : Math.max(0, entries.length - FIRST_ENTRIES)
  for (const row of rows) {
    if (row.last < first) continue
    // Cut at fixed places, so a block keeps its rows as entries are added.
    const start = row.at - (row.at % BLOCK_ENTRIES)
    const block = blocks.at(-1)
    if (block?.start === start) block.rows.push(draw(row))
    else blocks.push({ start, rows: [draw(row)] })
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
}: {
  jobId: string
  seq: number
  item: TranscriptItem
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
    case 'result':
      return (
        <div className="turn-end">
          {!item.isError && <CheckIcon size={14} />}
          {item.isError ? 'Stopped after' : 'Done in'} {formatDuration(item.durationMs)}
        </div>
      )
    case 'error':
      return <pre className="msg error-text">{item.message}</pre>
    case 'tool-use':
    case 'tool-result':
    case 'agent-step':
    case 'agent-end':
      return null
  }
})
