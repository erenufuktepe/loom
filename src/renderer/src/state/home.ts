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

/** An approval in full, for Home: what Claude wants to do, everything it would act on, and Claude's own reason. */
export interface ApprovalText {
  what: string
  detail: string
  reason: string | null
}

/** Claude Code's own tools: what they do, and the one input that says to what. */
const KNOWN_TOOLS: Record<string, [what: string, key: string]> = {
  Bash: ['Run a command', 'command'],
  PowerShell: ['Run a command', 'command'],
  Read: ['Read a file', 'file_path'],
  Write: ['Write a file', 'file_path'],
  Edit: ['Edit a file', 'file_path'],
  MultiEdit: ['Edit a file', 'file_path'],
  NotebookEdit: ['Edit a notebook', 'notebook_path'],
  WebFetch: ['Open a web page', 'url'],
  WebSearch: ['Search the web', 'query'],
}

/** Any other tool lists all its input: nothing it was given stays out of sight before you allow it. */
export function approvalText({ toolName, title, description, input }: PermissionRequest): ApprovalText {
  const [what, key] = (Object.hasOwn(KNOWN_TOOLS, toolName) ? KNOWN_TOOLS[toolName] : undefined) ?? [`Use ${toolName}`, '']
  const value = input[key]
  const reason = description ?? (key === 'command' && typeof input.description === 'string' ? input.description : null)
  const all = Object.entries(input).map(([name, given]) => `${name}: ${typeof given === 'string' ? given : JSON.stringify(given)}`)
  const outside = input.dangerouslyDisableSandbox === true ? ' outside the sandbox' : ''
  return { what: `${title ?? what}${outside}`, detail: typeof value === 'string' && value.trim() ? value.trim() : all.join('\n'), reason }
}

/** Home's heading: what waits on you first, then what runs; a queued job isn't working yet. */
export function homeHeadline({ needsYou, failed, working, ready }: HomeSections): string {
  const queued = working.filter((job) => job.status === 'queued').length
  const running = working.length - queued
  const parts = []
  if (needsYou.length > 0) parts.push(`${needsYou.length} ${needsYou.length === 1 ? 'needs' : 'need'} you`)
  if (failed.length > 0) parts.push(`${failed.length} failed`)
  if (running > 0) parts.push(`${running} working`)
  if (queued > 0) parts.push(`${queued} queued`)
  if (parts.length > 0) return parts.join(' · ')
  return ready.length > 0 ? `${ready.length} ready to review` : 'Nothing running'
}

/** "2:05 PM" today, "yesterday 11:15 PM", else with the date: when something happened, in the user's own format. */
export function whenText(at: number, now: number, locale?: string): string {
  const time = new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  const day = new Date(now)
  if (new Date(at).toDateString() === day.toDateString()) return time
  day.setDate(day.getDate() - 1)
  if (new Date(at).toDateString() === day.toDateString()) return `yesterday ${time}`
  return `${new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${time}`
}

function isFailed(job: Job): boolean {
  return job.status === 'failed' || (job.status === 'idle' && job.lastOutcome === 'failed')
}

function byNewest(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * Home's Jira cards: In progress (to get back to) and To do (to start), each list cut at `limit`. Cards whose job is
 * already on Home (`shownKeys`) are left out; `more` counts the ones the limits cut.
 */
export function homeJiraCards(
  cards: JiraCard[],
  shownKeys: ReadonlySet<string> = new Set(),
  limit = 4,
): { todo: JiraCard[]; inProgress: JiraCard[]; more: number } {
  const open = (stage: JiraCard['stage']) => cards.filter((card) => card.stage === stage && !shownKeys.has(card.key))
  const todo = open('todo')
  const inProgress = open('in-progress')
  const more = Math.max(0, todo.length - limit) + Math.max(0, inProgress.length - limit)
  return { todo: todo.slice(0, limit), inProgress: inProgress.slice(0, limit), more }
}

/** The job last worked on for a Jira card, if any. */
export function jobForCard(jobs: Job[], key: string): Job | null {
  return byNewest(jobs.filter((job) => job.jiraKey === key))[0] ?? null
}

/** "storefront, billing-api and 4 more": the repos the first-run step found. */
export function startRepos(names: string[], limit = 3): string {
  // One more by name is shorter than "and 1 more".
  if (names.length <= limit + 1) return new Intl.ListFormat('en', { type: 'conjunction' }).format(names)
  return `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`
}
