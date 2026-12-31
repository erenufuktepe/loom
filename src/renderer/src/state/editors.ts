import type { CompareScope } from '@shared/models'

/** A tab in the editor area. */
export type EditorTab =
  | { kind: 'job'; jobId: string }
  /** A repo's empty conversation: it becomes a job when its first message is sent. */
  | { kind: 'chat'; projectId: string }
  /** A repo's own files, in its checkout: one open at a time, kept in `openFiles` under this tab's key. */
  | { kind: 'files'; projectId: string }
  /** A general chat not yet started: it runs above your repos (see `state/general.ts`) and can start jobs in them. */
  | { kind: 'general' }
  | { kind: 'new-job' }
  /** Your Jira cards in a column per status. */
  | { kind: 'board' }
  /** Several jobs side by side, live. */
  | { kind: 'watch' }
  /** Your repos by machine. */
  | { kind: 'repos' }
  /** Every job, newest first, with search and a repo filter (`state/history.ts`). */
  | { kind: 'history' }
  /** Where to add a repo (`project`) or a workspace, a folder of repos (`root`): this computer or another machine. */
  | { kind: 'location-picker'; mode: 'project' | 'root' }

export function tabKey(tab: EditorTab): string {
  switch (tab.kind) {
    case 'job':
      return `job:${tab.jobId}`
    case 'chat':
      return `chat:${tab.projectId}`
    case 'files':
      return filesKey(tab.projectId)
    case 'general':
      return 'general'
    case 'new-job':
      return 'new-job'
    case 'board':
      return 'board'
    case 'watch':
      return 'watch'
    case 'repos':
      return 'repos'
    case 'history':
      return 'history'
    case 'location-picker':
      return `location-picker:${tab.mode}`
  }
}

const FILES_PREFIX = 'files:'

/** The key of a repo's Files tab, and of the file open in it. */
export function filesKey(projectId: string): string {
  return FILES_PREFIX + projectId
}

export function projectOfFilesKey(key: string): string | null {
  return key.startsWith(FILES_PREFIX) ? key.slice(FILES_PREFIX.length) : null
}

/** The location picker's heading and tab name. */
export function pickerTitle(mode: 'project' | 'root'): string {
  return mode === 'project' ? 'Add a repo' : 'Add a workspace'
}

export function tabScope(tab: EditorTab): CompareScope | null {
  if (tab.kind === 'job') return { kind: 'job', id: tab.jobId }
  return tab.kind === 'chat' || tab.kind === 'files' ? { kind: 'project', id: tab.projectId } : null
}

export function sameScope(a: CompareScope | null, b: CompareScope | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.id === b.id
}

/** Pages the sidebar leads to: one tab at a time, so looking around doesn't fill the strip. */
const isPage = (tab: EditorTab): boolean => ['board', 'watch', 'repos', 'history'].includes(tab.kind)

/** Adds `tab` after the active one, or keeps it where it is if it's open. A page takes the place of another page. */
export function openTab(tabs: EditorTab[], active: string | null, tab: EditorTab): EditorTab[] {
  const key = tabKey(tab)
  if (tabs.some((open) => tabKey(open) === key)) return tabs
  if (isPage(tab) && tabs.some(isPage)) return tabs.map((open) => (isPage(open) ? tab : open))
  const activeIndex = tabs.findIndex((open) => tabKey(open) === active)
  const at = activeIndex >= 0 ? activeIndex + 1 : tabs.length
  return [...tabs.slice(0, at), tab, ...tabs.slice(at)]
}

/** Removes the tabs `drop` picks; a closed active tab hands over to its right neighbour, else its left one. */
export function closeTabs(
  tabs: EditorTab[],
  active: string | null,
  drop: (tab: EditorTab) => boolean,
): { tabs: EditorTab[]; active: string | null } {
  const kept = tabs.filter((tab) => !drop(tab))
  if (active === null || kept.some((tab) => tabKey(tab) === active)) return { tabs: kept, active }
  const activeIndex = tabs.findIndex((tab) => tabKey(tab) === active)
  const after = tabs.slice(activeIndex + 1).find((tab) => !drop(tab))
  const before = tabs.slice(0, Math.max(activeIndex, 0)).reverse().find((tab) => !drop(tab))
  const next = after ?? before
  return { tabs: kept, active: next ? tabKey(next) : null }
}

/** The tab `step` places from the active one, wrapping round; with none active, the first or the last. */
export function neighbourTab(tabs: EditorTab[], active: string | null, step: 1 | -1): string | null {
  const at = tabs.findIndex((tab) => tabKey(tab) === active)
  const next = at < 0 ? (step === 1 ? 0 : tabs.length - 1) : (at + step + tabs.length) % tabs.length
  return tabs[next] ? tabKey(tabs[next]) : null
}

/** The tab Ctrl/Cmd+1 to 9 picks: 9 is the last one, however many there are. */
export function numberedTab(tabs: EditorTab[], digit: number): string | null {
  const tab = digit === 9 ? tabs[tabs.length - 1] : tabs[digit - 1]
  return tab ? tabKey(tab) : null
}

/** A path's last part, and the folder it's in. */
export function fileName(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/')
  return { name: path.slice(slash + 1), folder: slash > 0 ? path.slice(0, slash) : '' }
}

/** Whether a tab goes when its project leaves the list (removed or hidden). */
export function closesWithProject(tab: EditorTab, keptProjectIds: Set<string>): boolean {
  const scope = tabScope(tab)
  return scope?.kind === 'project' && !keptProjectIds.has(scope.id)
}

/** The window title, as VS Code's title bar shows it: the active tab's name, then the app. */
export function windowTitle(tab: EditorTab | undefined, jobTitle: (jobId: string) => string | undefined): string {
  const name = tab ? tabName(tab, jobTitle) : undefined
  return name ? `${name} — Loom` : 'Loom'
}

function tabName(tab: EditorTab, jobTitle: (jobId: string) => string | undefined): string | undefined {
  switch (tab.kind) {
    case 'job':
      return jobTitle(tab.jobId)
    case 'chat':
    case 'general':
      return 'New chat'
    case 'files':
      return 'Files'
    case 'new-job':
      return 'New job'
    case 'board':
      return 'Board'
    case 'watch':
      return 'Watch'
    case 'repos':
      return 'Repos'
    case 'history':
      return 'Chats'
    case 'location-picker':
      return pickerTitle(tab.mode)
  }
}

/** The job a click on a repo reopens: the one with the most recent activity. */
export function latestJobId(jobs: { id: string; projectId: string; updatedAt: number }[], projectId: string): string | null {
  let latest: { id: string; updatedAt: number } | null = null
  for (const job of jobs) {
    if (job.projectId === projectId && (!latest || job.updatedAt > latest.updatedAt)) latest = job
  }
  return latest?.id ?? null
}

/** Where a new chat with no repo given starts: the open job's repo, else the first one. */
export function newChatProjectId(state: {
  activeJobId: string | null
  jobs: Record<string, { projectId: string }>
  projects: { id: string }[]
}): string | null {
  const fromJob = state.activeJobId ? state.jobs[state.activeJobId]?.projectId : undefined
  return fromJob ?? state.projects[0]?.id ?? null
}
