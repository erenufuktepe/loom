import type { ChatMatch, Job, Project } from '@shared/models'

/** The Chats page's filter: words to find, and one project or all. */
export interface HistoryFilter {
  query: string
  projectId: string | null
}

export type HistoryGroupTitle = 'Today' | 'Yesterday' | 'This week' | 'Earlier'

export interface HistoryGroup {
  title: HistoryGroupTitle
  jobs: Job[]
}

const GENERAL_PREFIX = 'General · '

/** A project's name as rows show it: a general chat's project by its folder alone. */
export function projectDisplayName(project: Project | undefined): string {
  if (!project) return ''
  return project.name.startsWith(GENERAL_PREFIX) ? project.name.slice(GENERAL_PREFIX.length) : project.name
}

/**
 * Every job of `projects` (the visible and general lists, so hidden ones and the standup's never show) that
 * matches `filter`, newest first, under Today / Yesterday / This week / Earlier. Each word of the query must
 * appear in the title, project name, branch or Jira key.
 */
export function historyGroups(jobs: Job[], projects: Project[], filter: HistoryFilter, now: number): HistoryGroup[] {
  const byId = new Map(projects.map((project) => [project.id, project]))
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (job: Job) => {
    const text = [job.title, projectDisplayName(byId.get(job.projectId)), job.worktree?.branch, job.jiraKey]
      .filter(Boolean)
      .join('\n')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  }
  const shown = jobs
    .filter((job) => byId.has(job.projectId) && (filter.projectId === null || job.projectId === filter.projectId))
    .filter(matches)
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const daysBack = (days: number) => new Date(today).setDate(today.getDate() - days)
  const starts: [HistoryGroupTitle, number][] = [
    ['Today', today.getTime()],
    ['Yesterday', daysBack(1)],
    ['This week', daysBack(6)],
    ['Earlier', -Infinity],
  ]
  const groups: HistoryGroup[] = []
  for (const job of shown) {
    const title = starts.find(([, start]) => job.updatedAt >= start)![0]
    const last = groups[groups.length - 1]
    if (last?.title === title) last.jobs.push(job)
    else groups.push({ title, jobs: [job] })
  }
  return groups
}

/** The chips that fit a glance, the picked repo always among them, and the rest for a menu. */
export function splitChips(chips: Project[], picked: string | null, room: number): { shown: Project[]; more: Project[] } {
  // One over is shown too: a menu of one repo saves nothing.
  if (chips.length <= room + 1) return { shown: chips, more: [] }
  const first = chips.slice(0, room)
  const chosen = chips.find((project) => project.id === picked)
  const shown = !chosen || first.includes(chosen) ? first : [...first, chosen]
  return { shown, more: chips.filter((project) => !shown.includes(project)) }
}

/** A chat found by what was said in it. */
export interface FoundChat {
  job: Job
  match: ChatMatch
}

/** The chats of `matches` to list under the ones `groups` already shows, with the same projects and repo filter. */
export function foundChats(
  matches: ChatMatch[],
  jobs: Record<string, Job>,
  projects: Project[],
  projectId: string | null,
  groups: HistoryGroup[],
): FoundChat[] {
  const listed = new Set(projects.map((project) => project.id))
  const above = new Set(groups.flatMap((group) => group.jobs.map((job) => job.id)))
  return matches.flatMap((match) => {
    const job = jobs[match.jobId]
    if (!job || above.has(job.id) || !listed.has(job.projectId)) return []
    return projectId === null || job.projectId === projectId ? [{ job, match }] : []
  })
}

/** The projects that have jobs, the most recently used first: the Chats page's repo chips. */
export function historyRepos(jobs: Job[], projects: Project[]): Project[] {
  const latest = new Map<string, number>()
  for (const job of jobs) latest.set(job.projectId, Math.max(latest.get(job.projectId) ?? -Infinity, job.updatedAt))
  return projects
    .filter((project) => latest.has(project.id))
    .sort((a, b) => latest.get(b.id)! - latest.get(a.id)!)
}

/**
 * The repo chips to show (All comes first in the view): none with one repo and none picked, since they'd filter
 * nothing; otherwise the repos with jobs, with a picked repo that has none in front, so All can always undo it.
 */
export function historyChips(jobs: Job[], projects: Project[], picked: string | null): Project[] {
  const repos = historyRepos(jobs, projects)
  const extra = projects.find((project) => project.id === picked && !repos.includes(project))
  const chips = extra ? [extra, ...repos] : repos
  return picked === null && chips.length < 2 ? [] : chips
}
