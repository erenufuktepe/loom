import { randomUUID } from 'node:crypto'
import {
  isApprovalMode,
  isEffortLevel,
  isTitleSource,
  type ApprovalMode,
  type EffortLevel,
  type Job,
  type JobKind,
  type JobStatus,
  type TitleSource,
  type TranscriptEntry,
  type TranscriptItem,
  type TurnOutcome,
  type Worktree,
} from '@shared/models'
import type { LoomDatabase } from '../db/LoomDatabase'

interface JobRow {
  id: string
  project_id: string
  title: string
  title_source: string
  kind: JobKind
  skill: string | null
  jira_key: string | null
  worktree: string | null
  session_id: string | null
  status: JobStatus
  cost_usd: number
  turn_started_at: number | null
  last_outcome: TurnOutcome | null
  model: string | null
  effort: string | null
  mode: string | null
  created_at: number
  updated_at: number
}

type PatchableField =
  | 'title'
  | 'titleSource'
  | 'sessionId'
  | 'status'
  | 'costUsd'
  | 'turnStartedAt'
  | 'lastOutcome'
  | 'model'
  | 'effort'
  | 'mode'

export type JobPatch = Partial<Pick<Job, PatchableField>>

const COLUMNS: Record<keyof JobPatch, string> = {
  title: 'title',
  titleSource: 'title_source',
  sessionId: 'session_id',
  status: 'status',
  costUsd: 'cost_usd',
  turnStartedAt: 'turn_started_at',
  lastOutcome: 'last_outcome',
  model: 'model',
  effort: 'effort',
  mode: 'mode',
}

export class JobStore {
  constructor(
    private readonly database: LoomDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  create(input: {
    /** Given when files were stored under it before the job exists; else a new one. */
    id?: string
    projectId: string
    title: string
    /** Defaults to `auto`: the title is the first line of the first message. */
    titleSource?: TitleSource
    kind: JobKind
    skill: string | null
    jiraKey?: string | null
    worktree?: Worktree | null
    model?: string | null
    effort?: EffortLevel | null
    /** Always concrete: a job with none would follow the last choices, which other jobs change. */
    mode: ApprovalMode
  }): Job {
    if (!isApprovalMode(input.mode)) throw new Error('A job needs a mode')
    const at = this.now()
    const job: Job = {
      id: input.id ?? randomUUID(),
      projectId: input.projectId,
      title: input.title,
      titleSource: input.titleSource ?? 'auto',
      kind: input.kind,
      skill: input.skill,
      jiraKey: input.jiraKey ?? null,
      worktree: input.worktree ?? null,
      sessionId: null,
      status: 'idle',
      costUsd: 0,
      turnStartedAt: null,
      lastOutcome: null,
      model: input.model ?? null,
      effort: input.effort ?? null,
      mode: input.mode,
      createdAt: at,
      updatedAt: at,
    }
    this.database
      .prepare(
        `INSERT INTO jobs (id, project_id, title, title_source, kind, skill, jira_key, worktree, session_id, status, cost_usd,
           model, effort, mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        job.id,
        job.projectId,
        job.title,
        job.titleSource,
        job.kind,
        job.skill,
        job.jiraKey,
        job.worktree ? JSON.stringify(job.worktree) : null,
        null,
        job.status,
        0,
        job.model,
        job.effort,
        job.mode,
        at,
        at,
      )
    return job
  }

  get(id: string): Job | null {
    const row = this.database.prepare('SELECT * FROM jobs WHERE id = ?').get(id)
    return row ? toJob(row as unknown as JobRow) : null
  }

  list(): Job[] {
    const rows = this.database.prepare('SELECT * FROM jobs ORDER BY updated_at DESC').all()
    return (rows as unknown as JobRow[]).map(toJob)
  }

  update(id: string, patch: JobPatch): Job {
    const keys = Object.keys(patch) as (keyof JobPatch)[]
    const assignments = [...keys.map((key) => `${COLUMNS[key]} = ?`), 'updated_at = ?']
    const values = [...keys.map((key) => patch[key] ?? null), this.now(), id]
    const row = this.database.prepare(`UPDATE jobs SET ${assignments.join(', ')} WHERE id = ? RETURNING *`).get(...values)
    if (!row) throw new Error(`Job ${id} not found`)
    return toJob(row as unknown as JobRow)
  }

  remove(id: string): void {
    this.database.prepare('DELETE FROM jobs WHERE id = ?').run(id)
  }

  /** Jobs that were mid-turn when the app last quit have no live process any more: their turn counts as stopped. */
  resetInterrupted(): void {
    this.database
      .prepare(
        `UPDATE jobs SET status = 'idle', last_outcome = 'stopped' WHERE status IN ('queued', 'running', 'needs-approval')`,
      )
      .run()
  }

  appendItem(jobId: string, item: TranscriptItem): TranscriptEntry {
    const row = this.database
      .prepare(
        `INSERT INTO transcript_items (job_id, seq, json)
         VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM transcript_items WHERE job_id = ?), ?)
         RETURNING seq`,
      )
      .get(jobId, jobId, JSON.stringify(item)) as { seq: number }
    return { seq: row.seq, item }
  }

  /** All or none, in one commit. */
  appendItems(jobId: string, items: TranscriptItem[]): void {
    this.database.transaction(() => {
      for (const item of items) this.appendItem(jobId, item)
    })
  }

  transcript(jobId: string): TranscriptEntry[] {
    const rows = this.database
      .prepare('SELECT seq, json FROM transcript_items WHERE job_id = ? ORDER BY seq')
      .all(jobId) as unknown as { seq: number; json: string }[]
    return rows.map((row) => ({ seq: row.seq, item: JSON.parse(row.json) as TranscriptItem }))
  }
}

function toJob(row: JobRow): Job {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    // A value a later version wrote reads as the first message's title, which Claude Code's may replace.
    titleSource: isTitleSource(row.title_source) ? row.title_source : 'auto',
    kind: row.kind,
    skill: row.skill,
    jiraKey: row.jira_key,
    worktree: row.worktree ? (JSON.parse(row.worktree) as Worktree) : null,
    sessionId: row.session_id,
    status: row.status,
    costUsd: row.cost_usd,
    turnStartedAt: row.turn_started_at,
    lastOutcome: row.last_outcome,
    model: row.model,
    // Values a later version wrote, or a hand edit, read as no choice.
    effort: isEffortLevel(row.effort) ? row.effort : null,
    mode: isApprovalMode(row.mode) ? row.mode : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
