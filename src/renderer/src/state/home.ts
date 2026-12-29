import type { JiraCard, Job, PermissionRequest } from '@shared/models'

/** Finished and failed jobs stay on Home and in the sidebar's Recent this long after their last turn. */
export const RECENT_MS = 24 * 60 * 60_000

export interface HomeSections {
  /** Waiting for a permission answer. */
  needsYou: Job[]
  /** Failed, or whose last turn failed, within the last day. */
  failed: Job[]
  /** Running or queued, oldest turn first. */
  working: Job[]
  /** Finished within the last day, newest first. */
  ready: Job[]
}

/** Home's lists. Jobs of projects not in the list (hidden ones, the standup's) are left out. */
export function homeSections(jobs: Job[], visibleProjectIds: Set<string>, now: number): HomeSections {
  const visible = jobs.filter((job) => visibleProjectIds.has(job.projectId))
  const recent = (job: Job) => now - job.updatedAt < RECENT_MS
  return {
    needsYou: byNewest(visible.filter((job) => job.status === 'needs-approval')),
    failed: byNewest(visible.filter((job) => isFailed(job) && recent(job))),
    working: visible
      .filter((job) => job.status === 'running' || job.status === 'queued')
      .sort((a, b) => (a.turnStartedAt ?? a.updatedAt) - (b.turnStartedAt ?? b.updatedAt)),
    ready: byNewest(visible.filter((job) => job.status === 'idle' && job.lastOutcome === 'done' && recent(job))),
  }
}

export interface SidebarGroups {
  needsYou: Job[]
  working: Job[]
  recent: Job[]
}

/** The sidebar's job lists: what needs you (approvals, then failures), what's working, then the latest others. */
export function sidebarGroups(jobs: Job[], visibleProjectIds: Set<string>, now: number, recentLimit = 8): SidebarGroups {
  const sections = homeSections(jobs, visibleProjectIds, now)
  const needsYou = [...sections.needsYou, ...sections.failed]
  const shown = new Set([...needsYou, ...sections.working].map((job) => job.id))
  const recent = byNewest(jobs.filter((job) => visibleProjectIds.has(job.projectId) && !shown.has(job.id))).slice(0, recentLimit)
  return { needsYou, working: sections.working, recent }
}

/** The next of the jobs that need you after the one on screen, wrapping round; the first when it isn't one of them. */
export function nextNeedingYou(needsYou: Job[], currentId: string | null): Job | null {
  const at = needsYou.findIndex((job) => job.id === currentId)
  return needsYou[(at + 1) % needsYou.length] ?? null
}

/** One line saying what a permission request would do: the command, the file, or the first text it was given. */
export function permissionSummary(request: PermissionRequest): string {
  const input = request.input
  for (const key of ['command', 'file_path', 'path', 'url', 'pattern']) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value.trim().split('\n')[0] ?? ''
  }
  const first = Object.values(input).find((value): value is string => typeof value === 'string' && value.trim() !== '')
  return first?.trim().split('\n')[0] ?? request.description ?? ''
}

/** Home's heading: what's working and what's waiting on you. */
export function homeHeadline(working: number, needsYou: number): string {
  if (working === 0 && needsYou === 0) return 'Nothing running'
  const parts = []
  if (working > 0) parts.push(`${working} ${working === 1 ? 'job' : 'jobs'} working`)
  if (needsYou > 0) parts.push(`${needsYou} ${needsYou === 1 ? 'needs' : 'need'} you`)
  return parts.join(' · ')
}

function isFailed(job: Job): boolean {
  return job.status === 'failed' || (job.status === 'idle' && job.lastOutcome === 'failed')
}

function byNewest(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Home's Jira cards: To do first (to start), then In progress (to get back to), each list cut at `limit`. */
export function homeJiraCards(cards: JiraCard[], limit = 4): { todo: JiraCard[]; inProgress: JiraCard[] } {
  return {
    todo: cards.filter((card) => card.stage === 'todo').slice(0, limit),
    inProgress: cards.filter((card) => card.stage === 'in-progress').slice(0, limit),
  }
}

/** The job last worked on for a Jira card, if any. */
export function jobForCard(jobs: Job[], key: string): Job | null {
  return byNewest(jobs.filter((job) => job.jiraKey === key))[0] ?? null
}
