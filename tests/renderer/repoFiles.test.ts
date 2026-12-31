import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileContent, Job, Project, ProjectLists } from '@shared/models'
import { useLoom } from '../../src/renderer/src/state/store'

const initial = useLoom.getState()
const store = () => useLoom.getState()
const KEY = 'files:p'
const SCOPE = { kind: 'project', id: 'p' }

const project = (fields: Partial<Project> = {}) => ({ id: 'p', name: 'demo', path: '/demo', hostId: null, rootId: null, ...fields }) as Project
const text = (value: string, mtimeMs = 1): FileContent => ({ kind: 'text', text: value, mtimeMs })
const job = (status: Job['status'], worktree: Job['worktree'] = null) =>
  ({ id: 'j', projectId: 'p', title: 'j', status, worktree, unread: false, updatedAt: 1 }) as Job

const files = { list: vi.fn(), read: vi.fn(), write: vi.fn() }
const projects = { changes: vi.fn(), repo: vi.fn(), remove: vi.fn(), list: vi.fn(), unlinkRoot: vi.fn() }
const confirm = vi.fn()
/** What showing Repos or connecting a machine asks for besides. */
const unanswered = () => Promise.reject(new Error('not served'))
const others = { kerberos: { status: unanswered }, kube: { list: unanswered }, auth: { check: unanswered, status: unanswered } }

beforeEach(() => {
  vi.resetAllMocks()
  files.list.mockResolvedValue({ files: ['a.ts', 'b.ts'], truncated: false })
  files.read.mockImplementation((_scope: unknown, path: string) => Promise.resolve(text(`text of ${path}`)))
  projects.changes.mockResolvedValue([])
  projects.repo.mockResolvedValue({ branch: 'main', changed: 0 })
  projects.remove.mockResolvedValue(undefined)
  projects.unlinkRoot.mockResolvedValue(undefined)
  projects.list.mockResolvedValue({ projects: [], roots: [], general: [] } satisfies ProjectLists)
  confirm.mockReturnValue(true)
  ;(globalThis as { window?: unknown }).window = { loom: { files, projects, ...others }, confirm }
  useLoom.setState({ ...initial, projects: [project()] }, true)
})

const settled = () => vi.waitFor(() => expect(store().files['project:p']?.status).toBe('ready'))
const edit = async () => {
  await store().openRepoFile('p', 'a.ts')
  store().editFile(KEY, 'mine')
}

describe("a repo's files", () => {
  it('opens a tab and reads the list, the changes and the branch', async () => {
    store().showFiles('p')
    await settled()
    expect(store()).toMatchObject({ activeTab: KEY, homeOpen: false, tabs: [{ kind: 'files', projectId: 'p' }] })
    expect(files.list).toHaveBeenCalledWith(SCOPE)
    expect(projects.changes).toHaveBeenCalledWith('p')
    expect(store().repos.p).toMatchObject({ status: 'ready', repo: { branch: 'main' } })
  })

  it('lists the files of a folder without git', async () => {
    projects.changes.mockRejectedValue(new Error('not in a git repository'))
    store().showFiles('p')
    await settled()
  })

  it('opens a file, and saves it with the time it was read at', async () => {
    files.write.mockResolvedValue({ ok: true, mtimeMs: 2 })
    store().showFiles('p')
    await edit()
    await store().saveFile(KEY)
    expect(files.write).toHaveBeenCalledWith(SCOPE, 'a.ts', 'mine', 1)
    expect(store().openFiles[KEY]).toMatchObject({ saved: 'mine', mtimeMs: 2, conflict: false })
  })

  it('keeps your text when the file changed on disk', async () => {
    files.write.mockResolvedValue({ ok: false, reason: 'conflict' })
    store().showFiles('p')
    await edit()
    await store().saveFile(KEY)
    expect(store().openFiles[KEY]).toMatchObject({ text: 'mine', conflict: true })
  })

  it('asks before another file takes the place of unsaved edits', async () => {
    store().showFiles('p')
    await edit()
    await store().openRepoFile('p', 'a.ts')
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockReturnValue(false)
    await store().openRepoFile('p', 'b.ts')
    expect(store().openFiles[KEY]).toMatchObject({ path: 'a.ts', text: 'mine' })
    confirm.mockReturnValue(true)
    await store().openRepoFile('p', 'b.ts')
    expect(store().openFiles[KEY]).toMatchObject({ path: 'b.ts', text: 'text of b.ts' })
  })

  it('drops a read that ends after another file was picked', async () => {
    let answer!: (content: FileContent) => void
    files.read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    store().showFiles('p')
    const slow = store().openRepoFile('p', 'a.ts')
    await store().openRepoFile('p', 'b.ts')
    answer(text('late'))
    await slow
    expect(store().openFiles[KEY]).toMatchObject({ path: 'b.ts', text: 'text of b.ts' })
  })

  it("reads a file that couldn't be read again when it's picked again", async () => {
    files.read.mockRejectedValueOnce(new Error('offline'))
    store().showFiles('p')
    await store().openRepoFile('p', 'a.ts')
    expect(store().openFiles[KEY]?.status).toBe('error')
    await store().openRepoFile('p', 'a.ts')
    expect(store().openFiles[KEY]?.status).toBe('text')
  })

  it("takes Claude's version when a turn in the checkout ends, but never over your edits", async () => {
    store().showFiles('p')
    await store().openRepoFile('p', 'a.ts')
    await settled()
    const endTurn = (worktree: Job['worktree'] = null) => {
      useLoom.setState({ jobs: { j: job('running', worktree) } })
      store().apply({ type: 'job', job: job('idle', worktree) })
    }
    files.read.mockResolvedValue(text('by Claude', 5))
    endTurn({ root: '/w', path: '/w', branch: 'fix', baseRef: 'main' })
    await settled()
    expect(store().openFiles[KEY]).toMatchObject({ text: 'text of a.ts' })
    endTurn()
    await vi.waitFor(() => expect(store().openFiles[KEY]).toMatchObject({ text: 'by Claude' }))
    store().editFile(KEY, 'mine')
    files.read.mockResolvedValue(text('again', 6))
    endTurn()
    await settled()
    expect(store().openFiles[KEY]).toMatchObject({ text: 'mine' })
  })

  it('reads everything again when its tab is shown again', async () => {
    store().showFiles('p')
    await store().openRepoFile('p', 'a.ts')
    await settled()
    store().showRepos()
    files.read.mockResolvedValue(text('newer', 5))
    files.list.mockResolvedValue({ files: ['a.ts', 'new.ts'], truncated: false })
    store().activateTab(KEY)
    await vi.waitFor(() => {
      expect(store().openFiles[KEY]).toMatchObject({ text: 'newer' })
      expect(store().files['project:p']).toMatchObject({ status: 'ready', list: { files: ['a.ts', 'new.ts'] } })
    })
  })

  it('reads the list once its machine connects', async () => {
    useLoom.setState({ projects: [project({ hostId: 'h' })], hosts: [{ id: 'h' }] as never })
    files.list.mockRejectedValueOnce(new Error('stopped'))
    store().showFiles('p')
    await vi.waitFor(() => expect(store().files['project:p']?.status).toBe('error'))
    store().apply({ type: 'host', state: { hostId: 'h', connection: 'connected' } } as never)
    await settled()
  })

  it('asks before closing the tab, or removing the repo, with unsaved edits', async () => {
    store().showFiles('p')
    await edit()
    confirm.mockReturnValue(false)
    store().closeTab(KEY)
    await store().removeProject('p')
    expect(projects.remove).not.toHaveBeenCalled()
    expect(store().tabs).toHaveLength(1)
    confirm.mockReturnValue(true)
    await store().removeProject('p')
    expect(store().tabs).toEqual([])
    expect(store().openFiles).toEqual({})
  })

  it('asks before removing a workspace whose repo has unsaved edits', async () => {
    useLoom.setState({ projects: [project({ rootId: 'r' })] })
    store().showFiles('p')
    await edit()
    confirm.mockReturnValue(false)
    await store().unlinkRoot('r')
    expect(projects.unlinkRoot).not.toHaveBeenCalled()
    await store().unlinkRoot('other')
    expect(projects.unlinkRoot).toHaveBeenCalledWith('other')
  })
})
