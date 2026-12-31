import type { Job } from '@shared/models'
import { neighbourTab, numberedTab } from './editors'
import { useFind } from './find'
import { projectDisplayName } from './history'
import { nextNeedingYou, sidebarGroups } from './home'
import { jobLabel } from './jobLabel'
import { useOverlay } from './overlay'
import type { PaletteItem } from './palette'
import { projectColour } from './projectColour'
import type { ShortcutHit } from './shortcuts'
import { projectById, useLoom, visibleIds, type LoomState } from './store'
import { THEMES, useTheme, type ThemeId } from './theme'

/** Jobs neither working nor needing you that the palette lists before anything is typed, as in the sidebar. */
const RECENT_SHOWN = 8

const store = () => useLoom.getState()

/** The job on screen, if any: Home hides the open tab. */
function shownJob(state: LoomState): Job | null {
  return (!state.homeOpen && state.activeJobId && state.jobs[state.activeJobId]) || null
}

function openNextNeedingYou(): void {
  const state = store()
  const { needsYou } = sidebarGroups(Object.values(state.jobs), visibleIds(state), Date.now())
  const next = nextNeedingYou(needsYou, shownJob(state)?.id ?? null)
  if (next) void state.openJob(next.id)
}

/** Ctrl+Tab and back. From Home, whose tabs are hidden, either goes back to the tab you left. */
function switchTab(step: 1 | -1): void {
  const { tabs, activeTab, homeOpen, activateTab } = store()
  const key = homeOpen && activeTab ? activeTab : neighbourTab(tabs, activeTab, step)
  if (key) activateTab(key)
}

/** Opens the find bar of the conversation on screen, with the text selected in it if it's a short one. */
function findInConversation(): void {
  const job = shownJob(store())
  if (!job) return
  const selection = globalThis.getSelection?.()
  const inTranscript = selection?.anchorNode?.parentElement?.closest('.transcript')
  const text = inTranscript ? selection!.toString().trim() : ''
  useFind.getState().open(job.id, text && text.length <= 100 && !text.includes('\n') ? text : undefined)
}

function closeShownTab(): void {
  const { activeTab, homeOpen, closeTab } = store()
  if (activeTab && !homeOpen) closeTab(activeTab)
}

export function runShortcut({ id, digit }: ShortcutHit): void {
  switch (id) {
    case 'palette':
      return useOverlay.getState().show('palette')
    case 'new-chat':
      return store().newGeneralChat()
    case 'needs-you':
      return openNextNeedingYou()
    case 'home':
      return store().showHome()
    case 'chats':
      return store().showHistory()
    case 'find':
      return findInConversation()
    case 'next-tab':
      return switchTab(1)
    case 'previous-tab':
      return switchTab(-1)
    case 'tab-number': {
      const key = numberedTab(store().tabs, digit ?? 0)
      return key ? store().activateTab(key) : undefined
    }
    case 'close-tab':
      return closeShownTab()
    case 'sidebar':
      return store().toggleSideBar()
  }
}

/** Everything the palette offers now: jobs (needing you, working, then recent), pages, actions and repos. */
export function paletteItems(state: LoomState, theme: ThemeId, now: number): PaletteItem[] {
  return [...jobItems(state, now), ...pageItems(state), ...actionItems(state, theme, now), ...repoItems(state)]
}

function jobItems(state: LoomState, now: number): PaletteItem[] {
  const groups = sidebarGroups(Object.values(state.jobs), visibleIds(state), now, Infinity)
  const item = (job: Job, searchOnly: boolean): PaletteItem => ({
    id: `job:${job.id}`,
    group: 'Jobs',
    label: job.title,
    detail: [projectDisplayName(projectById(state, job.projectId)), jobLabel(job, undefined).short].filter(Boolean).join(' · '),
    keywords: [job.jiraKey, job.worktree?.branch].filter(Boolean).join(' '),
    status: job.status,
    colour: projectColour(job.projectId),
    searchOnly,
    run: () => {
      // Deleted since the palette opened.
      if (store().jobs[job.id]) void store().openJob(job.id)
    },
  })
  return [
    ...[...groups.needsYou, ...groups.working].map((job) => item(job, false)),
    ...groups.recent.map((job, index) => item(job, index >= RECENT_SHOWN)),
  ]
}

function pageItems(state: LoomState): PaletteItem[] {
  const page = (id: string, label: string, run: () => void, more: Partial<PaletteItem> = {}): PaletteItem => ({
    id: `page:${id}`,
    group: 'Pages',
    label,
    run,
    ...more,
  })
  return [
    page('new-chat', 'New chat', () => store().newGeneralChat(), { keywords: 'general new job ask', shortcut: 'new-chat' }),
    ...(state.projects.length > 0
      ? [page('new-job', 'New job', () => store().showNewJob(null), { keywords: 'job in a repo skill jira card branch' })]
      : []),
    page('home', 'Home', () => store().showHome(), { shortcut: 'home' }),
    page('watch', 'Watch', () => store().showWatch()),
    page('board', 'Board', () => store().showBoard(), { keywords: 'jira cards' }),
    page('repos', 'Repos', () => store().showRepos(), { keywords: 'projects machines kerberos kubeconfig' }),
    page('chats', 'Chats', () => store().showHistory(), { keywords: 'history search', shortcut: 'chats' }),
  ]
}

function actionItems(state: LoomState, theme: ThemeId, now: number): PaletteItem[] {
  const action = (id: string, label: string, run: () => void, more: Partial<PaletteItem> = {}): PaletteItem => ({
    id: `action:${id}`,
    group: 'Actions',
    label,
    run,
    ...more,
  })
  const items: PaletteItem[] = []
  const shown = shownJob(state)
  const { needsYou, working } = sidebarGroups(Object.values(state.jobs), visibleIds(state), now)

  if (needsYou.length > 0) items.push(action('needs-you', 'Next job that needs you', openNextNeedingYou, { shortcut: 'needs-you' }))
  for (const job of [...needsYou.filter((waiting) => waiting.status === 'needs-approval'), ...working]) {
    items.push(action(`stop:${job.id}`, `Stop ${job.title}`, () => void store().stop(job.id), { searchOnly: job.id !== shown?.id }))
  }
  if (shown && state.projects.some((project) => project.id === shown.projectId)) {
    const label = state.workPaneOpen ? 'Hide changes and files' : 'Show changes and files'
    items.push(action('work-pane', label, () => store().toggleWorkPane(), { keywords: 'toggle changes pane diff' }))
  }
  if (shown) {
    items.push(
      action('find', 'Find in conversation', findInConversation, { keywords: 'search text', shortcut: 'find' }),
      action('save-conversation', 'Save conversation…', () => void store().saveConversation(shown.id), {
        keywords: 'export markdown file download',
      }),
    )
  }
  items.push(
    action('sidebar', state.sideBarOpen ? 'Hide sidebar' : 'Show sidebar', () => store().toggleSideBar(), {
      keywords: 'toggle',
      shortcut: 'sidebar',
    }),
  )
  if (state.tabs.length > 0) {
    if (!state.homeOpen) items.push(action('close-tab', 'Close tab', closeShownTab, { shortcut: 'close-tab' }))
    items.push(
      action('next-tab', 'Next tab', () => switchTab(1), { shortcut: 'next-tab' }),
      action('previous-tab', 'Previous tab', () => switchTab(-1), { shortcut: 'previous-tab' }),
    )
  }
  items.push(action('refresh-prs', 'Refresh pull requests', () => void store().loadPullRequests(), { keywords: 'github prs reload' }))
  if (state.jira?.state === 'connected') {
    items.push(action('refresh-jira', 'Refresh Jira cards', () => void store().loadJiraCards(true), { keywords: 'board reload' }))
  }
  items.push(
    action('add-project', 'Add a repo…', () => store().showLocationPicker('project'), { keywords: 'project folder' }),
    action('link-root', 'Add a workspace…', () => store().showLocationPicker('root'), {
      keywords: 'link folder of repos projects server ssh coder machine',
    }),
  )
  for (const option of THEMES) {
    if (option.id === theme) continue
    items.push(
      action(`theme:${option.id}`, `Theme: ${option.label}`, () => useTheme.getState().setTheme(option.id), {
        keywords: 'switch colours colors appearance',
      }),
    )
  }
  items.push(action('shortcuts', 'Keyboard shortcuts', () => useOverlay.getState().show('shortcuts'), { keywords: 'keys help' }))
  return items
}

function repoItems(state: LoomState): PaletteItem[] {
  return state.projects.flatMap((project): PaletteItem[] => {
    const host = state.hosts.find((other) => other.id === project.hostId)?.label
    const row = { group: 'Repos' as const, detail: host, colour: projectColour(project.id) }
    const has = () => store().projects.some((other) => other.id === project.id)
    return [
      { ...row, id: `repo:${project.id}`, label: project.name, keywords: 'repo latest chat', run: () => has() && store().openProjectChat(project.id) },
      {
        ...row,
        id: `new-chat:${project.id}`,
        label: `New chat in ${project.name}`,
        searchOnly: true,
        run: () => has() && store().newChat(project.id),
      },
      {
        ...row,
        id: `files:${project.id}`,
        label: `Browse files in ${project.name}`,
        keywords: 'open edit',
        searchOnly: true,
        run: () => has() && store().showFiles(project.id),
      },
    ]
  })
}

/** The palette's one row when nothing matches: the same words, looked for in what was said. */
export function searchChatsItem(query: string): PaletteItem {
  return {
    id: 'action:search-chats',
    group: 'Actions',
    label: `Search conversations for “${query}”`,
    shortcut: 'chats',
    run: () => {
      store().showHistory()
      store().setHistoryFilter({ query, projectId: null })
    },
  }
}
