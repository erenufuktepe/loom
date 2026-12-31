import { describe, expect, it } from 'vitest'
import {
  closeTabs,
  closesWithProject,
  fileName,
  latestJobId,
  neighbourTab,
  newChatProjectId,
  numberedTab,
  openTab,
  sameScope,
  tabKey,
  tabScope,
  type EditorTab,
  windowTitle,
} from '../../src/renderer/src/state/editors'

const scope = { kind: 'job' as const, id: 'j1' }
const job: EditorTab = { kind: 'job', jobId: 'j1' }
const other: EditorTab = { kind: 'job', jobId: 'j2' }
const board: EditorTab = { kind: 'board' }
const keys = (tabs: EditorTab[]) => tabs.map(tabKey)

describe('tabKey', () => {
  it('keys the location picker by what it adds, with no scope', () => {
    expect(tabKey({ kind: 'location-picker', mode: 'root' })).toBe('location-picker:root')
    expect(tabKey({ kind: 'location-picker', mode: 'project' })).toBe('location-picker:project')
    expect(tabScope({ kind: 'location-picker', mode: 'root' })).toBeNull()
  })
})

describe('openTab', () => {
  it('adds a new tab right after the active one', () => {
    expect(keys(openTab([job, board], tabKey(job), other))).toEqual(keys([job, other, board]))
  })

  it('adds at the end when nothing is active', () => {
    expect(keys(openTab([job], null, board))).toEqual(keys([job, board]))
  })

  it('leaves an open tab where it is', () => {
    const tabs = [job, board]
    expect(openTab(tabs, null, board)).toBe(tabs)
  })

  it('puts a page in the place of the page already open', () => {
    expect(keys(openTab([board, job], tabKey(job), { kind: 'repos' }))).toEqual(['repos', tabKey(job)])
  })
})

describe('closeTabs', () => {
  const tabs = [job, other, board]

  it('hands the active tab over to its right neighbour', () => {
    expect(closeTabs(tabs, tabKey(other), (tab) => tabKey(tab) === tabKey(other)).active).toBe(tabKey(board))
  })

  it('falls back to the left neighbour, then to nothing', () => {
    expect(closeTabs(tabs, tabKey(board), (tab) => tab.kind === 'board').active).toBe(tabKey(other))
    expect(closeTabs(tabs, tabKey(job), () => true)).toEqual({ tabs: [], active: null })
  })

  it('keeps the active tab when another one closes', () => {
    expect(closeTabs(tabs, tabKey(job), (tab) => tab.kind === 'board')).toEqual({ tabs: [job, other], active: tabKey(job) })
  })
})

describe('scopes', () => {
  it('gives a job tab its job and the new-job tab none', () => {
    expect(tabScope(job)).toEqual(scope)
    expect(tabScope({ kind: 'new-job' })).toBeNull()
    expect(sameScope(tabScope(job), scope)).toBe(true)
    expect(sameScope(null, scope)).toBe(false)
  })
})

describe('fileName', () => {
  it('splits a path into its name and folder', () => {
    expect(fileName('src/main/a.ts')).toEqual({ name: 'a.ts', folder: 'src/main' })
    expect(fileName('a.ts')).toEqual({ name: 'a.ts', folder: '' })
  })
})

describe('closesWithProject', () => {
  const chat: EditorTab = { kind: 'chat', projectId: 'p1' }

  it("closes a gone project's empty chat", () => {
    expect(closesWithProject(chat, new Set(['p2']))).toBe(true)
  })

  it("belongs to its repo, so a gone repo's files close too", () => {
    const files: EditorTab = { kind: 'files', projectId: 'p1' }
    expect(tabKey(files)).toBe('files:p1')
    expect(tabScope(files)).toEqual({ kind: 'project', id: 'p1' })
    expect(closesWithProject(files, new Set(['p2']))).toBe(true)
  })

  it("leaves kept projects' tabs and job tabs alone", () => {
    expect(closesWithProject(chat, new Set(['p1']))).toBe(false)
    expect(closesWithProject(job, new Set(['p2']))).toBe(false)
  })
})

describe('windowTitle', () => {
  const jobTitle = (id: string) => (id === 'j1' ? 'Fix the login' : undefined)

  it("names the active tab, like VS Code's title bar", () => {
    expect(windowTitle(job, jobTitle)).toBe('Fix the login — Loom')
    expect(windowTitle(board, jobTitle)).toBe('Board — Loom')
    expect(windowTitle({ kind: 'new-job' }, jobTitle)).toBe('New job — Loom')
    expect(windowTitle({ kind: 'history' }, jobTitle)).toBe('Chats — Loom')
  })

  it('keys the Chats tab as history', () => {
    expect(tabKey({ kind: 'history' })).toBe('history')
  })

  it('is just Loom with no tab or an unknown job', () => {
    expect(windowTitle(undefined, jobTitle)).toBe('Loom')
    expect(windowTitle({ kind: 'job', jobId: 'gone' }, jobTitle)).toBe('Loom')
  })
})

describe('chat tabs', () => {
  const chat: EditorTab = { kind: 'chat', projectId: 'p1' }

  it('has one empty chat per project, titled New chat, in that project', () => {
    expect(tabKey(chat)).toBe('chat:p1')
    expect(tabScope(chat)).toEqual({ kind: 'project', id: 'p1' })
    expect(windowTitle(chat, () => undefined)).toBe('New chat — Loom')
  })
})

describe('latestJobId', () => {
  const at = (id: string, projectId: string, updatedAt: number) => ({ id, projectId, updatedAt })

  it("picks the project's most recently active job", () => {
    const jobs = [at('a', 'p1', 10), at('b', 'p1', 30), at('c', 'p2', 99), at('d', 'p1', 20)]
    expect(latestJobId(jobs, 'p1')).toBe('b')
  })

  it('is null for a project without jobs', () => {
    expect(latestJobId([at('c', 'p2', 99)], 'p1')).toBeNull()
  })
})

describe('newChatProjectId', () => {
  const projects = [{ id: 'p1' }, { id: 'p2' }]
  const jobs = { j1: { projectId: 'p2' } }

  it("uses the open job's repo, then the first repo", () => {
    expect(newChatProjectId({ activeJobId: 'j1', jobs, projects })).toBe('p2')
    expect(newChatProjectId({ activeJobId: null, jobs, projects })).toBe('p1')
  })

  it('is null with no repos', () => {
    expect(newChatProjectId({ activeJobId: null, jobs: {}, projects: [] })).toBeNull()
  })
})

describe('neighbourTab', () => {
  it('goes to the next or previous tab, wrapping round', () => {
    expect(neighbourTab([job, other, board], 'job:j1', 1)).toBe('job:j2')
    expect(neighbourTab([job, other, board], 'board', 1)).toBe('job:j1')
    expect(neighbourTab([job, other, board], 'job:j1', -1)).toBe('board')
  })

  it('starts at an end with none active, and has nowhere to go without tabs', () => {
    expect(neighbourTab([job, other], null, 1)).toBe('job:j1')
    expect(neighbourTab([job, other], null, -1)).toBe('job:j2')
    expect(neighbourTab([], null, 1)).toBeNull()
  })
})

describe('numberedTab', () => {
  it('picks by place, 9 being the last', () => {
    expect(numberedTab([job, other], 2)).toBe('job:j2')
    expect(numberedTab([job, other], 3)).toBeNull()
    expect(numberedTab([job, other], 9)).toBe('job:j2')
    expect(numberedTab([], 9)).toBeNull()
  })
})
