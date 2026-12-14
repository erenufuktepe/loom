import { describe, expect, it } from 'vitest'
import {
  closeTabs,
  closesWithProject,
  fileName,
  latestJobId,
  newChatProjectId,
  openTab,
  pinTab,
  sameScope,
  tabKey,
  tabScope,
  type EditorTab,
  windowTitle,
} from '../../src/renderer/src/state/editors'

const scope = { kind: 'job' as const, id: 'j1' }
const job: EditorTab = { kind: 'job', jobId: 'j1' }
const file = (path: string, preview = true): EditorTab => ({ kind: 'file', scope, path, preview })
const diff = (path: string, preview = true): EditorTab => ({ kind: 'diff', scope, path, oldPath: null, preview })
const keys = (tabs: EditorTab[]) => tabs.map(tabKey)
const never = () => false

describe('tabKey', () => {
  it('keeps a file and its diff apart, and the same path in two scopes apart', () => {
    const other = { kind: 'project' as const, id: 'j1' }
    const all = [file('a.ts'), diff('a.ts'), { ...file('a.ts'), scope: other }]
    expect(new Set(keys(all)).size).toBe(3)
  })

  it('keys the location picker by what it adds, with no scope', () => {
    expect(tabKey({ kind: 'location-picker', mode: 'root' })).toBe('location-picker:root')
    expect(tabKey({ kind: 'location-picker', mode: 'project' })).toBe('location-picker:project')
    expect(tabScope({ kind: 'location-picker', mode: 'root' })).toBeNull()
  })
})

describe('openTab', () => {
  it('adds a new tab right after the active one', () => {
    const tabs = [job, file('a.ts', false)]
    expect(keys(openTab(tabs, tabKey(job), file('b.ts', false), never))).toEqual(keys([job, file('b.ts'), file('a.ts')]))
  })

  it('adds at the end when nothing is active', () => {
    expect(keys(openTab([job], null, file('a.ts'), never))).toEqual(keys([job, file('a.ts')]))
  })

  it('replaces the open preview with a new preview, in its place', () => {
    const tabs = [file('a.ts'), job]
    expect(keys(openTab(tabs, tabKey(job), diff('b.ts'), never))).toEqual(keys([diff('b.ts'), job]))
  })

  it("keeps a preview that can't be dropped and adds the new one beside it", () => {
    const tabs = [file('a.ts')]
    const opened = openTab(tabs, tabKey(file('a.ts')), file('b.ts'), () => true)
    expect(keys(opened)).toEqual(keys([file('a.ts'), file('b.ts')]))
  })

  it('leaves an open tab where it is, and opening it for good keeps a preview', () => {
    const tabs = [job, file('a.ts')]
    expect(openTab(tabs, null, file('a.ts'), never)).toBe(tabs)
    expect(openTab(tabs, null, file('a.ts', false), never)[1]).toEqual(file('a.ts', false))
  })
})

describe('pinTab', () => {
  it('turns a preview into a kept tab and leaves other tabs alone', () => {
    const tabs = [job, file('a.ts')]
    expect(pinTab(tabs, tabKey(file('a.ts')))[1]).toEqual(file('a.ts', false))
    expect(pinTab(tabs, tabKey(job))).toBe(tabs)
  })
})

describe('closeTabs', () => {
  const tabs = [job, file('a.ts'), file('b.ts')]

  it('hands the active tab over to its right neighbour', () => {
    const closed = closeTabs(tabs, tabKey(file('a.ts')), (tab) => tabKey(tab) === tabKey(file('a.ts')))
    expect(closed.active).toBe(tabKey(file('b.ts')))
  })

  it('falls back to the left neighbour, then to nothing', () => {
    expect(closeTabs(tabs, tabKey(file('b.ts')), (tab) => tab.kind === 'file').active).toBe(tabKey(job))
    expect(closeTabs(tabs, tabKey(job), () => true)).toEqual({ tabs: [], active: null })
  })

  it('keeps the active tab when another one closes', () => {
    expect(closeTabs(tabs, tabKey(job), (tab) => tab.kind === 'file')).toEqual({ tabs: [job], active: tabKey(job) })
  })
})

describe('scopes', () => {
  it('gives a job tab its job and the new-job tab none', () => {
    expect(tabScope(job)).toEqual(scope)
    expect(tabScope({ kind: 'new-job' })).toBeNull()
    expect(sameScope(tabScope(file('a.ts')), scope)).toBe(true)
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
  const projectFile: EditorTab = { kind: 'file', scope: { kind: 'project', id: 'p1' }, path: 'a.ts', preview: false }
  const kept = new Set(['p2'])

  it("closes a gone project's tabs, but never one with unsaved edits", () => {
    expect(closesWithProject(projectFile, kept, () => false)).toBe(true)
    expect(closesWithProject(projectFile, kept, () => true)).toBe(false)
  })

  it("leaves kept projects' tabs and job tabs alone", () => {
    expect(closesWithProject(projectFile, new Set(['p1']), () => false)).toBe(false)
    expect(closesWithProject(job, kept, () => false)).toBe(false)
  })
})

describe('windowTitle', () => {
  const jobTitle = (id: string) => (id === 'j1' ? 'Fix the login' : undefined)

  it("names the active tab, like VS Code's title bar", () => {
    expect(windowTitle(job, jobTitle)).toBe('Fix the login — Loom')
    expect(windowTitle(file('src/a.ts'), jobTitle)).toBe('a.ts — Loom')
    expect(windowTitle(diff('src/a.ts'), jobTitle)).toBe('a.ts (Working Tree) — Loom')
    expect(windowTitle({ kind: 'new-job' }, jobTitle)).toBe('New job — Loom')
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

  it("uses the current job's repo, then the current repo, then the first repo", () => {
    expect(newChatProjectId({ activeJobId: 'j1', activeProjectId: null, jobs, projects })).toBe('p2')
    expect(newChatProjectId({ activeJobId: null, activeProjectId: 'p2', jobs, projects })).toBe('p2')
    expect(newChatProjectId({ activeJobId: null, activeProjectId: null, jobs, projects })).toBe('p1')
  })

  it('is null with no repos', () => {
    expect(newChatProjectId({ activeJobId: null, activeProjectId: null, jobs: {}, projects: [] })).toBeNull()
  })
})
