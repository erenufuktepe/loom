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

/** Streamed text is sent on this often at most: each event is an IPC message and a render. */
const DELTA_MS = 40
/** How long an interrupted turn may take to end before its process is closed. */
const STOP_GRACE_MS = 10_000
/** How long a follow-up the ended turn left unanswered may take to start its own turn, before the job counts as done. */
const FOLLOW_UP_GRACE_MS = 15_000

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
  /** Jobs whose turn was interrupted and hasn't ended yet, with the timer that closes a session that never answers. */
  private readonly stopping = new Map<string, unknown>()
  /** Jobs between a turn that ended and the follow-up Claude Code runs next, with the timer that stops waiting for it. */
  private readonly followUps = new Map<string, unknown>()
  /** Streamed text not sent on yet, per job. */
  private readonly deltas = new Map<string, { text: string; timer: unknown }>()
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
    this.emit({ type: 'job', job })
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
    this.deps.jobs.appendItems(job.id, input.items)
    const adopted = this.deps.jobs.update(job.id, { sessionId: input.sessionId })
    this.emit({ type: 'job', job: adopted })
    return adopted
  }

  send(jobId: string, text: string, files?: SavedAttachments): void {
    if (!this.deps.jobs.get(jobId)) throw new Error('Job not found')
    this.clearSuggestion(jobId)
    this.addItem(jobId, { kind: 'user', text, ...(files ? { attachments: files.attachments } : {}) })
    const message: Outgoing = { text: withPaths(text, files?.paths ?? []), images: files?.images ?? [] }
    if (this.stopping.has(jobId)) {
      // Sent into the turn being interrupted it could be dropped with it, or run after the job shows as stopped.
      this.waiting.push({ jobId, message })
    } else if (this.active.has(jobId)) {
      this.deliver(jobId, message)
    } else if (this.active.size >= this.maxConcurrent) {
      this.waiting.push({ jobId, message })
      this.showQueued(jobId)
    } else {
      this.startTurn(jobId, message)
    }
  }

  async stop(jobId: string): Promise<void> {
    const wasQueued = this.waiting.some((entry) => entry.jobId === jobId)
    this.waiting = this.waiting.filter((entry) => entry.jobId !== jobId)
    if (!this.active.has(jobId)) {
      // A background subagent asks after its job's turn ended: stopping the job ends that subagent too.
      if (this.deps.broker.hasPending(jobId)) {
        this.deps.broker.forgetJob(jobId)
        void this.closeSession(jobId)
      }
      if (wasQueued) this.updateJob(jobId, { status: 'idle', lastOutcome: 'stopped' })
      return
    }
    this.deps.broker.forgetJob(jobId)
    if (this.opening.delete(jobId)) {
      this.finishTurn(jobId, 'stopped')
      return
    }
    if (this.stopping.has(jobId)) return
    // Its timer would end the job as finished, not stopped.
    this.clearFollowUp(jobId)
    const giveUp = () => {
      // The turn ended meanwhile (and maybe a new one began): nothing left to stop.
      if (this.stopping.get(jobId) !== timer) return
      void this.closeSession(jobId)
      this.finishTurn(jobId, 'stopped')
    }
    const timer = this.timers.set(giveUp, STOP_GRACE_MS)
    this.stopping.set(jobId, timer)
    try {
      await this.sessions.get(jobId)?.interrupt()
    } catch {
      giveUp()
    }
  }

  /**
   * Ends whatever the job is doing and closes its session; resolves once the process is gone (or won't go). Windows
   * can't delete a worktree a process still runs in.
   */
  async halt(jobId: string): Promise<void> {
    const working = this.active.has(jobId) || this.waiting.some((entry) => entry.jobId === jobId)
    const closed = this.end(jobId)
    if (working) this.updateJob(jobId, { status: 'idle', lastOutcome: 'stopped' })
    this.drain()
    await closed
  }

  /** Drops everything held for the job, its session included, without recording an outcome. */
  private end(jobId: string): void | Promise<void> {
    this.waiting = this.waiting.filter((entry) => entry.jobId !== jobId)
    this.active.delete(jobId)
    this.clearStopping(jobId)
    this.clearFollowUp(jobId)
    this.deps.broker.forgetJob(jobId)
    this.opening.delete(jobId)
    const closed = this.closeSession(jobId)
    if (this.activities.delete(jobId)) this.emit({ type: 'activity', jobId, activity: null })
    this.clearSuggestion(jobId)
    return closed
  }

  remove(jobId: string): void {
    void this.end(jobId)
    this.dropDelta(jobId)
    const job = this.deps.jobs.get(jobId)
    this.deps.jobs.remove(jobId)
    if (job) this.deps.onRemove?.(job)
    this.emit({ type: 'job-removed', jobId })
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
      void this.closeSession(jobId)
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
      else void this.closeSession(jobId)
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

  /** Called when a permission request for the job opens or closes; a background subagent's can come between turns. */
  permissionChanged(jobId: string): void {
    const job = this.deps.jobs.get(jobId)
    if (!job) return
    const status = this.statusNow(jobId, job.lastOutcome)
    if (status !== job.status) this.updateJob(jobId, { status })
  }

  private statusNow(jobId: string, lastOutcome: TurnOutcome | null): JobStatus {
    if (this.deps.broker.hasPending(jobId)) return 'needs-approval'
    if (this.active.has(jobId)) return 'running'
    if (this.waiting.some((entry) => entry.jobId === jobId)) return 'queued'
    return lastOutcome === 'failed' ? 'failed' : 'idle'
  }

  /** The wait counts as part of the turn; startTurn restarts the clock when it runs. */
  private showQueued(jobId: string): void {
    this.updateJob(jobId, { status: this.statusNow(jobId, null), turnStartedAt: this.now(), lastOutcome: null, unread: false })
  }

  /** You looked at how its last turn ended. */
  markRead(jobId: string): void {
    const job = this.deps.jobs.markRead(jobId)
    if (job) this.emit({ type: 'job', job })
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
      void session.close()
    }
  }

  /** Jobs in a turn, in the queue, or whose background subagents still run: what quitting would cut off. */
  workingCount(): number {
    return new Set([...this.active, ...this.waiting.map((entry) => entry.jobId), ...this.agents.keys()]).size
  }

  shutdown(): void {
    this.opening.clear()
    this.waiting = []
    for (const jobId of [...this.stopping.keys()]) this.clearStopping(jobId)
    for (const jobId of [...this.followUps.keys()]) this.clearFollowUp(jobId)
    for (const jobId of [...this.sessions.keys()]) void this.closeSession(jobId)
    for (const jobId of [...this.deltas.keys()]) this.dropDelta(jobId)
  }

  private lastChoices(): ChatChoices {
    return this.deps.chatChoices?.() ?? STARTING_CHOICES
  }

  private startTurn(jobId: string, message: Outgoing): void {
    this.showTurn(jobId)
    let session: Session | null
    try {
      session = this.sessions.get(jobId) ?? this.openSession(jobId)
    } catch (error) {
      // Thrown on, it would keep the slot, and reach whichever job's turn end started this one from the queue.
      this.addItem(jobId, { kind: 'error', message: errorMessage(error) })
      this.finishTurn(jobId, 'failed')
      return
    }
    if (session) session.send(message.text, message.images)
    else this.opening.get(jobId)?.push(message)
  }

  /**
   * Claude Code began a turn by itself, to act on a finished background subagent. It's already running, so it doesn't
   * wait for a slot.
   */
  private turnBegan(jobId: string): void {
    this.showTurn(jobId)
    this.drain()
  }

  private showTurn(jobId: string): void {
    this.active.add(jobId)
    this.clearSuggestion(jobId)
    this.clearIdleTimer(jobId)
    this.updateJob(jobId, { status: this.statusNow(jobId, null), turnStartedAt: this.now(), lastOutcome: null, unread: false })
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
        // Reported at the start of every turn.
        this.clearFollowUp(jobId)
        this.deps.jobs.update(jobId, { sessionId: event.sessionId })
        return
      case 'delta':
        this.addDelta(jobId, event.text)
        return
      case 'activity':
        this.clearFollowUp(jobId)
        if (!this.active.has(jobId)) this.turnBegan(jobId)
        this.setActivity(jobId, { phase: event.phase, tool: event.tool })
        return
      case 'mode':
        this.sessionModeChanged(jobId, session, event.mode)
        return
      case 'suggestion':
        // One that arrives during a turn is already out of date.
        if (this.active.has(jobId)) return
        this.suggestions.add(jobId)
        this.emit({ type: 'suggestion', jobId, text: event.text })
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
        // One that ends unseen (no activity came first) must not end a message waiting in the queue.
        if (!this.active.has(jobId)) return
        const outcome = this.stopping.has(jobId) ? 'stopped' : event.isError ? 'failed' : 'done'
        if (event.followUp && outcome !== 'stopped') this.awaitFollowUp(jobId, outcome)
        else this.finishTurn(jobId, outcome)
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

  /**
   * A message sent just as the turn ended runs next in the same session: the job goes on working, and a session due to
   * reopen for new choices stays open until that message is answered.
   */
  private awaitFollowUp(jobId: string, outcome: TurnOutcome): void {
    this.clearFollowUp(jobId)
    this.untrackAgents(jobId, (background) => !background)
    this.followUps.set(jobId, this.timers.set(() => this.finishTurn(jobId, outcome), FOLLOW_UP_GRACE_MS))
  }

  private clearFollowUp(jobId: string): void {
    if (!this.followUps.has(jobId)) return
    this.timers.clear(this.followUps.get(jobId))
    this.followUps.delete(jobId)
  }

  private finishTurn(jobId: string, outcome: TurnOutcome): void {
    this.active.delete(jobId)
    this.clearStopping(jobId)
    this.clearFollowUp(jobId)
    if (this.activities.delete(jobId)) this.emit({ type: 'activity', jobId, activity: null })
    // A foreground subagent can't outlive its turn; background ones end with their own notice.
    this.untrackAgents(jobId, (background) => !background)
    const resting = outcome === 'failed' ? 'failed' : 'idle'
    // A background subagent can still be waiting for an answer.
    const status = this.deps.broker.hasPending(jobId) ? 'needs-approval' : resting
    // The page marks it read again at once if you're looking at it. A job you stopped yourself is no news.
    const job = this.updateJob(jobId, { status, lastOutcome: outcome, unread: outcome !== 'stopped' })
    const session = this.sessions.get(jobId)
    if (session && this.staleSessions.has(session)) void this.closeSession(jobId)
    else if (session) this.scheduleIdleClose(jobId)
    if (job) this.deps.onTurnEnd?.(job)
    this.drain()
    // A message sent while it was being stopped is still behind another job's.
    if (!this.active.has(jobId) && this.waiting.some((entry) => entry.jobId === jobId)) this.showQueued(jobId)
  }

  private clearSuggestion(jobId: string): void {
    if (this.suggestions.delete(jobId)) this.emit({ type: 'suggestion', jobId, text: null })
  }

  private drain(): void {
    for (;;) {
      // Later messages of a job that just started go to it at once, so they stay ahead of ones sent from now on.
      const index = this.waiting.findIndex(({ jobId }) =>
        this.active.has(jobId) ? !this.stopping.has(jobId) : this.active.size < this.maxConcurrent,
      )
      if (index < 0) return
      const [next] = this.waiting.splice(index, 1)
      if (this.active.has(next!.jobId)) this.deliver(next!.jobId, next!.message)
      else this.startTurn(next!.jobId, next!.message)
    }
  }

  private clearStopping(jobId: string): void {
    if (!this.stopping.has(jobId)) return
    this.timers.clear(this.stopping.get(jobId))
    this.stopping.delete(jobId)
  }

  /** Every event about a job goes through here, so its streamed text always arrives before what followed it. */
  private emit(event: LoomEvent): void {
    if (event.type === 'job') this.flushDelta(event.job.id)
    else if ('jobId' in event) this.flushDelta(event.jobId)
    this.deps.emit(event)
  }

  private addDelta(jobId: string, text: string): void {
    const waiting = this.deltas.get(jobId)
    if (waiting) waiting.text += text
    else this.deltas.set(jobId, { text, timer: this.timers.set(() => this.flushDelta(jobId), DELTA_MS) })
  }

  private flushDelta(jobId: string): void {
    const text = this.dropDelta(jobId)
    if (text) this.deps.emit({ type: 'delta', jobId, text })
  }

  private dropDelta(jobId: string): string | null {
    const waiting = this.deltas.get(jobId)
    if (!waiting) return null
    this.timers.clear(waiting.timer)
    this.deltas.delete(jobId)
    return waiting.text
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
    this.emit({ type: 'item', jobId, entry })
  }

  private updateJob(jobId: string, patch: JobPatch): Job | null {
    if (!this.deps.jobs.get(jobId)) return null
    const job = this.deps.jobs.update(jobId, patch)
    this.emit({ type: 'job', job })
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
    this.emit({ type: 'agents', jobId, running: [...(this.agents.get(jobId)?.keys() ?? [])] })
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
    this.emit({ type: 'activity', jobId, activity })
  }

  private scheduleIdleClose(jobId: string): void {
    this.clearIdleTimer(jobId)
    const handle = this.timers.set(() => {
      this.idleTimers.delete(jobId)
      if (!this.active.has(jobId) && !this.agents.get(jobId)?.size) void this.closeSession(jobId)
    }, this.idleCloseMs)
    this.idleTimers.set(jobId, handle)
  }

  private clearIdleTimer(jobId: string): void {
    const handle = this.idleTimers.get(jobId)
    if (handle === undefined) return
    this.timers.clear(handle)
    this.idleTimers.delete(jobId)
  }

  private closeSession(jobId: string): void | Promise<void> {
    this.clearIdleTimer(jobId)
    const session = this.sessions.get(jobId)
    if (!session) return
    this.sessions.delete(jobId)
    this.reportedCost.delete(session)
    this.staleSessions.delete(session)
    this.release(session)
    const closed = session.close()
    // Its events are ignored from here on, so what it still had open ends here.
    this.deps.broker.denyPending(jobId)
    this.untrackAgents(jobId, () => true)
    return closed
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
