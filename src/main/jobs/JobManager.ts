import {
  isApprovalMode,
  STARTING_CHOICES,
  type ApprovalMode,
  type ChatChoices,
  type Job,
  type JobActivity,
  type JobStatus,
  type LoomEvent,
  type NewJobInput,
  type Project,
  type TitleSource,
  type TranscriptItem,
  type TurnOutcome,
  type Worktree,
} from '@shared/models'
import { isAgentCall, startsInBackground } from '@shared/agentTools'
import { errorMessage, type Session, type SessionConfig, type SessionEvent, type SessionFactory } from '../agent/AgentSession'
import type { PermissionBroker } from '../agent/PermissionBroker'
import type { ProjectStore } from '../projects/ProjectStore'
import { assertChoices } from '../settings/ChatChoicesSetting'
import { withPaths, type OutgoingImage, type SavedAttachments } from './AttachmentStore'
import type { JobPatch, JobStore } from './JobStore'

export interface Timers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

/** Where and how a job's session runs; `release` is called once the session closes. */
export interface SessionContext {
  cwd: string
  spawn?: SessionConfig['spawn']
  extras?: SessionConfig['extras']
  additionalDirectories?: string[]
  release?: () => void
}

export interface JobManagerDeps {
  jobs: JobStore
  projects: ProjectStore
  broker: PermissionBroker
  createSession: SessionFactory
  emit: (event: LoomEvent) => void
  onTurnEnd?: (job: Job) => void
  /** Called when a job is deleted, while its project still exists. */
  onRemove?: (job: Job) => void
  /**
   * Prepares a session before it opens. A promise (a workspace to connect to) delays the session, with messages
   * queued meanwhile; a plain value opens it at once. Defaults to the job's folder on this computer.
   */
  sessionContext?: (job: Job, project: Project) => SessionContext | Promise<SessionContext>
  claudeExecutable?: string
  /**
   * The last choices: a new job's model, effort and mode when its input leaves them out, and the mode of an old job
   * that has none. Defaults to Claude Code's model and effort in auto mode.
   */
  chatChoices?: () => ChatChoices
  maxConcurrent?: number
  idleCloseMs?: number
  timers?: Timers
  now?: () => number
}

/** A message as it goes to Claude. */
interface Outgoing {
  text: string
  images: OutgoingImage[]
}

const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
}

/**
 * Runs jobs: one Claude Code session per job, at most `maxConcurrent` turns at
 * once (the rest wait in a queue), sessions resumed after a restart and closed
 * when idle so quiet jobs don't hold a process.
 */
export class JobManager {
  private readonly sessions = new Map<string, Session>()
  private readonly reportedCost = new Map<Session, number>()
  private readonly idleTimers = new Map<string, unknown>()
  private readonly active = new Set<string>()
  private readonly stopping = new Set<string>()
  private readonly activities = new Map<string, JobActivity>()
  /** Subagents still running per job: Agent call id → whether it runs in the background (outlives its call). */
  private readonly agents = new Map<string, Map<string, boolean>>()
  /** The suggested next message per job; it arrives after the turn ends, so a turn's end doesn't clear it. */
  private readonly suggestions = new Set<string>()
  /** Messages for sessions whose context is still being prepared, by job. */
  private readonly opening = new Map<string, Outgoing[]>()
  private readonly releases = new Map<Session, () => void>()
  /** Sessions whose choices differ from the job's stored ones: closed when their turn ends, reopened on the next message. */
  private readonly staleSessions = new Set<Session>()
  /** Sessions with a mode change from the user on its way: the mode they report meanwhile is the old one. */
  private readonly changingMode = new Map<Session, number>()
  private waiting: { jobId: string; message: Outgoing }[] = []
  private readonly maxConcurrent: number
  private readonly idleCloseMs: number
  private readonly timers: Timers
  private readonly now: () => number

  constructor(private readonly deps: JobManagerDeps) {
    this.maxConcurrent = deps.maxConcurrent ?? 3
    this.idleCloseMs = deps.idleCloseMs ?? 10 * 60_000
    this.timers = deps.timers ?? realTimers
    this.now = deps.now ?? Date.now
  }

  /** Checks the input before anything is created, so a worktree is only made for a job that will exist. */
  validate(input: NewJobInput): string {
    if (!this.deps.projects.get(input.projectId)) throw new Error('Project not found')
    assertChoices(input)
    const skill = input.kind === 'skill' ? input.skill?.trim() : undefined
    if (input.kind === 'skill' && !skill) throw new Error('A skill job needs a skill')
    const prompt = input.prompt.trim()
    const text = skill ? `/${skill}${prompt ? ` ${prompt}` : ''}` : prompt
    if (!text && !input.attachments?.length) throw new Error('Write what the job should do')
    return text
  }

  /** `saved`: the input's attachments, already stored under the id the job gets. */
  create(input: NewJobInput, worktree: Worktree | null = null, saved?: { jobId: string; files: SavedAttachments }): Job {
    const text = this.validate(input)
    const skill = input.kind === 'skill' ? input.skill?.trim() : undefined
    const last = this.lastChoices()
    const jiraKey = input.jiraKey?.trim() || null
    const title = input.title?.trim()
    const job = this.deps.jobs.create({
      id: saved?.jobId,
      projectId: input.projectId,
      title: title || titleFrom(text || (saved?.files.attachments[0]?.name ?? '')),
      titleSource: jiraKey ? 'jira' : title ? 'user' : 'auto',
      kind: input.kind,
      skill: skill ?? null,
      jiraKey,
      worktree,
      model: input.model !== undefined ? input.model : last.model,
      effort: input.effort !== undefined ? input.effort : last.effort,
      mode: input.mode ?? last.mode,
    })
    this.deps.emit({ type: 'job', job })
    this.send(job.id, text, saved?.files)
    return this.deps.jobs.get(job.id) ?? job
  }

  /**
   * Brings in a Claude Code session started outside Loom as an idle chat job holding its conversation; the next
   * message resumes that session in the project folder. Nothing runs until then.
   */
  adopt(input: { projectId: string; sessionId: string; title: string; titleSource: TitleSource; items: TranscriptItem[] }): Job {
    if (!this.deps.projects.get(input.projectId)) throw new Error('Project not found')
    if (this.deps.jobs.list().some((job) => job.sessionId === input.sessionId)) {
      throw new Error('That Claude Code chat is already in Loom')
    }
    const last = this.lastChoices()
    const job = this.deps.jobs.create({
      projectId: input.projectId,
      title: input.title,
      titleSource: input.titleSource,
      kind: 'chat',
      skill: null,
      model: last.model,
      effort: last.effort,
      mode: last.mode,
    })
    for (const item of input.items) this.deps.jobs.appendItem(job.id, item)
    const adopted = this.deps.jobs.update(job.id, { sessionId: input.sessionId })
    this.deps.emit({ type: 'job', job: adopted })
    return adopted
  }

  send(jobId: string, text: string, files?: SavedAttachments): void {
    if (!this.deps.jobs.get(jobId)) throw new Error('Job not found')
    this.clearSuggestion(jobId)
    this.addItem(jobId, { kind: 'user', text, ...(files ? { attachments: files.attachments } : {}) })
    const message: Outgoing = { text: withPaths(text, files?.paths ?? []), images: files?.images ?? [] }
    if (this.active.has(jobId)) {
      this.deliver(jobId, message)
    } else if (this.active.size >= this.maxConcurrent) {
      this.waiting.push({ jobId, message })
      // The wait counts as part of the turn; startTurn restarts the clock when it runs.
      this.updateJob(jobId, { status: 'queued', turnStartedAt: this.now(), lastOutcome: null })
    } else {
      this.startTurn(jobId, message)
    }
  }

  async stop(jobId: string): Promise<void> {
    const wasQueued = this.waiting.some((entry) => entry.jobId === jobId)
    this.waiting = this.waiting.filter((entry) => entry.jobId !== jobId)
    if (!this.active.has(jobId)) {
      if (wasQueued) this.updateJob(jobId, { status: 'idle', lastOutcome: 'stopped' })
      return
    }
    this.deps.broker.forgetJob(jobId)
    if (this.opening.delete(jobId)) {
      this.finishTurn(jobId, 'stopped')
      return
    }
    this.stopping.add(jobId)
    try {
      await this.sessions.get(jobId)?.interrupt()
    } catch {
      this.closeSession(jobId)
      this.finishTurn(jobId, 'stopped')
    }
  }

  remove(jobId: string): void {
    this.waiting = this.waiting.filter((entry) => entry.jobId !== jobId)
    this.deps.broker.forgetJob(jobId)
    this.opening.delete(jobId)
    this.closeSession(jobId)
    this.active.delete(jobId)
    this.stopping.delete(jobId)
    this.activities.delete(jobId)
    this.agents.delete(jobId)
    this.clearSuggestion(jobId)
    const job = this.deps.jobs.get(jobId)
    this.deps.jobs.remove(jobId)
    if (job) this.deps.onRemove?.(job)
    this.deps.emit({ type: 'job-removed', jobId })
    this.drain()
  }

  removeProject(projectId: string): void {
    for (const job of this.deps.jobs.list()) if (job.projectId === projectId) this.remove(job.id)
    this.deps.projects.remove(projectId)
  }

  /**
   * Stores the job's new choices and applies the changed ones to its open session, without interrupting a turn.
   * Going back to a default (null) model or effort, or a change the session refuses, is applied by reopening the
   * session with the stored choices: now when it's idle, or when its turn ends. A live reset would go to Claude Code's
   * built-in default and skip the user's own settings, which a new session honours.
   */
  async setChoices(jobId: string, patch: Partial<ChatChoices>): Promise<Job> {
    assertChoices(patch)
    const job = this.deps.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    const changed: Partial<ChatChoices> = {}
    if (patch.model !== undefined && patch.model !== job.model) changed.model = patch.model
    if (patch.effort !== undefined && patch.effort !== job.effort) changed.effort = patch.effort
    if (patch.mode !== undefined && patch.mode !== job.mode) changed.mode = patch.mode
    if (Object.keys(changed).length === 0) return job
    const updated = this.updateJob(jobId, changed) ?? job
    const session = this.sessions.get(jobId)
    if (!session) return updated
    const reopen = changed.model === null || changed.effort === null
    if (reopen && !this.active.has(jobId)) {
      this.closeSession(jobId)
      return updated
    }
    // Each change is tried even when another one is refused.
    const results = await Promise.allSettled([
      changed.model ? session.setModel(changed.model) : null,
      changed.effort ? session.setEffort(changed.effort) : null,
      changed.mode !== undefined ? this.changeMode(session, changed.mode) : null,
    ])
    if (this.sessions.get(jobId) !== session) return updated
    if (reopen || results.some((result) => result.status === 'rejected')) {
      if (this.active.has(jobId)) this.staleSessions.add(session)
      else this.closeSession(jobId)
    }
    return updated
  }

  private async changeMode(session: Session, mode: ApprovalMode): Promise<void> {
    this.changingMode.set(session, (this.changingMode.get(session) ?? 0) + 1)
    try {
      await session.setPermissionMode(mode)
    } finally {
      const left = (this.changingMode.get(session) ?? 1) - 1
      if (left > 0) this.changingMode.set(session, left)
      else this.changingMode.delete(session)
    }
  }

  /**
   * Claude Code changes the mode by itself: it leaves plan mode when the user approves the plan, and Claude can enter
   * it. The job shows and reopens with the mode its session reports, unless Loom doesn't offer it, the user's own
   * change is still on its way, or the session will be reopened with the stored mode anyway.
   */
  private sessionModeChanged(jobId: string, session: Session, mode: string): void {
    if (!isApprovalMode(mode) || this.changingMode.has(session) || this.staleSessions.has(session)) return
    if (this.deps.jobs.get(jobId)?.mode === mode) return
    this.updateJob(jobId, { mode })
  }

  /** Called when a permission request for the job opens or closes. */
  permissionChanged(jobId: string): void {
    if (!this.active.has(jobId)) return
    this.setStatus(jobId, this.deps.broker.hasPending(jobId) ? 'needs-approval' : 'running')
  }

  /**
   * A workspace's connection dropped: every open session on it fails with that message and closes. The next
   * message opens a new session, which resumes the conversation.
   */
  connectionLost(hostId: string, label: string): void {
    for (const [jobId, session] of [...this.sessions]) {
      const job = this.deps.jobs.get(jobId)
      if (!job || this.deps.projects.get(job.projectId)?.hostId !== hostId) continue
      this.onSessionEvent(jobId, session, { type: 'error', message: `Lost the connection to ${label}` })
      this.onSessionEvent(jobId, session, { type: 'closed' })
      session.close()
    }
  }

  shutdown(): void {
    this.opening.clear()
    for (const jobId of [...this.sessions.keys()]) this.closeSession(jobId)
  }

  private lastChoices(): ChatChoices {
    return this.deps.chatChoices?.() ?? STARTING_CHOICES
  }

  private startTurn(jobId: string, message: Outgoing): void {
    this.active.add(jobId)
    this.clearSuggestion(jobId)
    this.clearIdleTimer(jobId)
    const session = this.sessions.get(jobId) ?? this.openSession(jobId)
    this.updateJob(jobId, { status: 'running', turnStartedAt: this.now(), lastOutcome: null })
    if (session) session.send(message.text, message.images)
    else this.opening.get(jobId)?.push(message)
  }

  /** Sends to the job's session, or queues the message while that session is still being prepared. */
  private deliver(jobId: string, message: Outgoing): void {
    const queued = this.opening.get(jobId)
    if (queued) queued.push(message)
    else this.sessions.get(jobId)?.send(message.text, message.images)
  }

  /** Opens the job's session now, or returns null while its context is prepared (see `opening`). */
  private openSession(jobId: string): Session | null {
    const job = this.deps.jobs.get(jobId)
    const project = job && this.deps.projects.get(job.projectId)
    if (!job || !project) throw new Error('Job or project not found')
    const context = this.deps.sessionContext?.(job, project) ?? { cwd: job.worktree?.path ?? project.path }
    if (!(context instanceof Promise)) return this.createSession(jobId, job, context)

    const queued: Outgoing[] = []
    this.opening.set(jobId, queued)
    // Stopped, removed or shut down meanwhile: the entry is gone or replaced.
    const current = () => this.opening.get(jobId) === queued
    const fail = (error: unknown) => {
      if (!current()) return
      this.opening.delete(jobId)
      this.addItem(jobId, { kind: 'error', message: errorMessage(error) })
      if (this.active.has(jobId)) this.finishTurn(jobId, 'failed')
    }
    void context.then((ready) => {
      if (!current()) return ready.release?.()
      try {
        const session = this.createSession(jobId, this.deps.jobs.get(jobId) ?? job, ready)
        this.opening.delete(jobId)
        for (const message of queued) session.send(message.text, message.images)
      } catch (error) {
        ready.release?.()
        fail(error)
      }
    }, fail)
    return null
  }

  private createSession(jobId: string, job: Job, context: SessionContext): Session {
    // The callback can fire before createSession returns, so it reads the session through a ref.
    const ref: { session?: Session } = {}
    const session = this.deps.createSession(
      {
        cwd: context.cwd,
        resume: job.sessionId,
        canUseTool: this.deps.broker.handlerFor(jobId),
        permissionMode: job.mode ?? this.lastChoices().mode,
        ...(job.model ? { model: job.model } : {}),
        ...(job.effort ? { effort: job.effort } : {}),
        claudeExecutable: this.deps.claudeExecutable,
        ...(context.spawn ? { spawn: context.spawn } : {}),
        ...(context.extras ? { extras: context.extras } : {}),
        ...(context.additionalDirectories ? { additionalDirectories: context.additionalDirectories } : {}),
      },
      (event) => {
        // Events from a session we already replaced or closed are stale.
        if (ref.session && this.sessions.get(jobId) === ref.session) this.onSessionEvent(jobId, ref.session, event)
      },
    )
    ref.session = session
    this.sessions.set(jobId, session)
    if (context.release) this.releases.set(session, context.release)
    return session
  }

  private onSessionEvent(jobId: string, session: Session, event: SessionEvent): void {
    switch (event.type) {
      case 'session':
        this.deps.jobs.update(jobId, { sessionId: event.sessionId })
        return
      case 'delta':
        this.deps.emit({ type: 'delta', jobId, text: event.text })
        return
      case 'activity':
        this.setActivity(jobId, { phase: event.phase, tool: event.tool })
        return
      case 'mode':
        this.sessionModeChanged(jobId, session, event.mode)
        return
      case 'suggestion':
        // One that arrives during a turn is already out of date.
        if (this.active.has(jobId)) return
        this.suggestions.add(jobId)
        this.deps.emit({ type: 'suggestion', jobId, text: event.text })
        return
      case 'agent-start':
        this.trackAgent(jobId, event.toolUseId, event.background)
        return
      case 'item':
        this.addItem(jobId, event.item)
        this.followAgents(jobId, event.item)
        return
      case 'turn-end': {
        this.addCost(jobId, session, event.totalCostUsd)
        this.finishTurn(jobId, this.stopping.has(jobId) ? 'stopped' : event.isError ? 'failed' : 'done')
        return
      }
      case 'error':
        this.addItem(jobId, { kind: 'error', message: event.message })
        return
      case 'closed':
        this.sessions.delete(jobId)
        this.reportedCost.delete(session)
        this.staleSessions.delete(session)
        this.release(session)
        this.deps.broker.forgetJob(jobId)
        this.clearSuggestion(jobId)
        this.untrackAgents(jobId, () => true)
        if (this.active.has(jobId)) this.finishTurn(jobId, this.stopping.has(jobId) ? 'stopped' : 'failed')
        return
    }
  }

  private finishTurn(jobId: string, outcome: TurnOutcome): void {
    this.active.delete(jobId)
    this.stopping.delete(jobId)
    if (this.activities.delete(jobId)) this.deps.emit({ type: 'activity', jobId, activity: null })
    // A foreground subagent can't outlive its turn; background ones end with their own notice.
    this.untrackAgents(jobId, (background) => !background)
    const job = this.updateJob(jobId, { status: outcome === 'failed' ? 'failed' : 'idle', lastOutcome: outcome })
    const session = this.sessions.get(jobId)
    if (session && this.staleSessions.has(session)) this.closeSession(jobId)
    else if (session) this.scheduleIdleClose(jobId)
    if (job) this.deps.onTurnEnd?.(job)
    this.drain()
  }

  private clearSuggestion(jobId: string): void {
    if (this.suggestions.delete(jobId)) this.deps.emit({ type: 'suggestion', jobId, text: null })
  }

  private drain(): void {
    while (this.waiting.length > 0) {
      const next = this.waiting[0]!
      if (this.active.has(next.jobId)) {
        this.waiting.shift()
        this.deliver(next.jobId, next.message)
        continue
      }
      if (this.active.size >= this.maxConcurrent) return
      this.waiting.shift()
      this.startTurn(next.jobId, next.message)
    }
  }

  /** The SDK reports cost as a running total per process; store only what is new. */
  private addCost(jobId: string, session: Session, totalCostUsd: number): void {
    const previous = this.reportedCost.get(session) ?? 0
    this.reportedCost.set(session, totalCostUsd)
    const added = Math.max(0, totalCostUsd - previous)
    const job = this.deps.jobs.get(jobId)
    if (job && added > 0) this.deps.jobs.update(jobId, { costUsd: job.costUsd + added })
  }

  private addItem(jobId: string, item: TranscriptItem): void {
    const entry = this.deps.jobs.appendItem(jobId, item)
    this.deps.emit({ type: 'item', jobId, entry })
  }

  private setStatus(jobId: string, status: JobStatus): Job | null {
    return this.updateJob(jobId, { status })
  }

  private updateJob(jobId: string, patch: JobPatch): Job | null {
    if (!this.deps.jobs.get(jobId)) return null
    const job = this.deps.jobs.update(jobId, patch)
    this.deps.emit({ type: 'job', job })
    return job
  }

  /** Keeps the running subagents in step with the transcript: an Agent call starts one, its end notice ends it. */
  private followAgents(jobId: string, item: TranscriptItem): void {
    if (isAgentCall(item)) {
      if (!this.agents.get(jobId)?.has(item.id)) this.trackAgent(jobId, item.id, startsInBackground(item.input))
    } else if (item.kind === 'tool-result') {
      this.untrackAgents(jobId, (background, id) => id === item.toolUseId && !background)
    } else if (item.kind === 'agent-end') {
      this.untrackAgents(jobId, (_background, id) => id === item.parentId)
    }
  }

  private trackAgent(jobId: string, toolUseId: string, background: boolean): void {
    const running = this.agents.get(jobId) ?? new Map<string, boolean>()
    const known = running.has(toolUseId)
    running.set(toolUseId, background || (running.get(toolUseId) ?? false))
    this.agents.set(jobId, running)
    if (!known) this.emitAgents(jobId)
  }

  private untrackAgents(jobId: string, ends: (background: boolean, toolUseId: string) => boolean): void {
    const running = this.agents.get(jobId)
    if (!running) return
    let changed = false
    for (const [id, background] of running) {
      if (ends(background, id)) changed = running.delete(id) || changed
    }
    if (!changed) return
    if (running.size === 0) this.agents.delete(jobId)
    this.emitAgents(jobId)
    // The idle close waited for the last background subagent.
    if (running.size === 0 && !this.active.has(jobId) && this.sessions.has(jobId)) this.scheduleIdleClose(jobId)
  }

  private emitAgents(jobId: string): void {
    this.deps.emit({ type: 'agents', jobId, running: [...(this.agents.get(jobId)?.keys() ?? [])] })
  }

  /** Sends the activity on only when it changes, so a stream of text deltas is one event. */
  private setActivity(jobId: string, next: Omit<JobActivity, 'since'>): void {
    const current = this.activities.get(jobId)
    const same =
      current?.phase === next.phase &&
      current.tool?.name === next.tool?.name &&
      current.tool?.summary === next.tool?.summary
    if (same || !this.active.has(jobId)) return
    const activity: JobActivity = next.tool ? { ...next, since: this.now() } : { phase: next.phase, since: this.now() }
    this.activities.set(jobId, activity)
    this.deps.emit({ type: 'activity', jobId, activity })
  }

  private scheduleIdleClose(jobId: string): void {
    this.clearIdleTimer(jobId)
    const handle = this.timers.set(() => {
      this.idleTimers.delete(jobId)
      if (!this.active.has(jobId) && !this.agents.get(jobId)?.size) this.closeSession(jobId)
    }, this.idleCloseMs)
    this.idleTimers.set(jobId, handle)
  }

  private clearIdleTimer(jobId: string): void {
    const handle = this.idleTimers.get(jobId)
    if (handle === undefined) return
    this.timers.clear(handle)
    this.idleTimers.delete(jobId)
  }

  private closeSession(jobId: string): void {
    this.clearIdleTimer(jobId)
    const session = this.sessions.get(jobId)
    if (!session) return
    this.sessions.delete(jobId)
    this.reportedCost.delete(session)
    this.staleSessions.delete(session)
    this.release(session)
    session.close()
  }

  private release(session: Session): void {
    const release = this.releases.get(session)
    this.releases.delete(session)
    release?.()
  }
}

function titleFrom(text: string): string {
  const line = text.split('\n')[0]!.trim()
  return line.length > 60 ? `${line.slice(0, 57)}…` : line
}
