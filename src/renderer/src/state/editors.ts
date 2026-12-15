import type { CompareScope } from '@shared/models'
import { compareKey } from './compare'

/**
 * A tab in the editor area. File and diff tabs open as a preview (single click), which the next preview replaces,
 * like VS Code; editing or double-clicking keeps them.
 */
export type EditorTab =
  | { kind: 'job'; jobId: string }
  /** A repo's empty conversation: it becomes a job when its first message is sent. */
  | { kind: 'chat'; projectId: string }
  /** A general chat not yet started: it runs above your repos (see `state/general.ts`) and can start jobs in them. */
  | { kind: 'general' }
  | { kind: 'new-job' }
  /** Your Jira cards in a column per status. */
  | { kind: 'board' }
  /** Several jobs side by side, live. */
  | { kind: 'watch' }
  /** Your repos by machine. */
  | { kind: 'repos' }
  /** Where to add a project (`project`) or link a folder of repos (`root`): this computer or a Coder workspace. */
  | { kind: 'location-picker'; mode: 'project' | 'root' }
  | { kind: 'file'; scope: CompareScope; path: string; preview: boolean }
  | { kind: 'diff'; scope: CompareScope; path: string; oldPath: string | null; preview: boolean }

export function tabKey(tab: EditorTab): string {
  switch (tab.kind) {
    case 'job':
      return `job:${tab.jobId}`
    case 'chat':
      return `chat:${tab.projectId}`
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
    case 'location-picker':
      return `location-picker:${tab.mode}`
    case 'file':
      return `file:${compareKey(tab.scope)}:${tab.path}`
    case 'diff':
      return `diff:${compareKey(tab.scope)}:${tab.path}`
  }
}

/** The location picker's heading and tab name. */
export function pickerTitle(mode: 'project' | 'root'): string {
  return mode === 'project' ? 'Add a project' : 'Link a folder of repos'
}

export function isPreview(tab: EditorTab): boolean {
  return (tab.kind === 'file' || tab.kind === 'diff') && tab.preview
}

export function tabScope(tab: EditorTab): CompareScope | null {
  if (tab.kind === 'job') return { kind: 'job', id: tab.jobId }
  if (tab.kind === 'chat') return { kind: 'project', id: tab.projectId }
  return tab.kind === 'file' || tab.kind === 'diff' ? tab.scope : null
}

export function sameScope(a: CompareScope | null, b: CompareScope | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.id === b.id
}

/**
 * Adds `tab` after the active one, or keeps it where it is if it's open (opening it for good keeps a preview).
 * A preview replaces the open preview unless `keep(key)` says that one must stay (it has unsaved edits).
 */
export function openTab(tabs: EditorTab[], active: string | null, tab: EditorTab, keep: (key: string) => boolean): EditorTab[] {
  const key = tabKey(tab)
  const existing = tabs.find((open) => tabKey(open) === key)
  if (existing) return isPreview(existing) && !isPreview(tab) ? pinTab(tabs, key) : tabs
  if (isPreview(tab)) {
    const previewIndex = tabs.findIndex((open) => isPreview(open) && !keep(tabKey(open)))
    if (previewIndex >= 0) return tabs.map((open, i) => (i === previewIndex ? tab : open))
  }
  const activeIndex = tabs.findIndex((open) => tabKey(open) === active)
  const at = activeIndex >= 0 ? activeIndex + 1 : tabs.length
  return [...tabs.slice(0, at), tab, ...tabs.slice(at)]
}

export function pinTab(tabs: EditorTab[], key: string): EditorTab[] {
  if (!tabs.some((tab) => isPreview(tab) && tabKey(tab) === key)) return tabs
  return tabs.map((tab) => ((tab.kind === 'file' || tab.kind === 'diff') && tabKey(tab) === key ? { ...tab, preview: false } : tab))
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

/** A path's last part, and the folder it's in. */
export function fileName(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/')
  return { name: path.slice(slash + 1), folder: slash > 0 ? path.slice(0, slash) : '' }
}

/** Whether a tab goes when its project leaves the list (removed or hidden); one with unsaved edits stays open. */
export function closesWithProject(tab: EditorTab, keptProjectIds: Set<string>, dirty: (key: string) => boolean): boolean {
  const scope = tabScope(tab)
  return scope?.kind === 'project' && !keptProjectIds.has(scope.id) && !dirty(tabKey(tab))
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
    case 'new-job':
      return 'New job'
    case 'board':
      return 'Board'
    case 'watch':
      return 'Watch'
    case 'repos':
      return 'Repos'
    case 'location-picker':
      return pickerTitle(tab.mode)
    case 'file':
      return fileName(tab.path).name
    case 'diff':
      return `${fileName(tab.path).name} (Working Tree)`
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

/** Where the Jobs header's + starts a chat: the current job's repo, else the current repo, else the first one. */
export function newChatProjectId(state: {
  activeJobId: string | null
  activeProjectId: string | null
  jobs: Record<string, { projectId: string }>
  projects: { id: string }[]
}): string | null {
  const fromJob = state.activeJobId ? state.jobs[state.activeJobId]?.projectId : undefined
  return fromJob ?? state.activeProjectId ?? state.projects[0]?.id ?? null
}
