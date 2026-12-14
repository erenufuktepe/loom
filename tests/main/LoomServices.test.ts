import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LoomServices } from '../../src/main/LoomServices'
import { Git } from '../../src/main/git/Git'
import { WorktreeManager } from '../../src/main/git/WorktreeManager'
import { LocalMachine } from '../../src/main/machines/LocalMachine'
import { RepoScanner } from '../../src/main/projects/RepoScanner'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'

const machine = new LocalMachine()

describe('LoomServices with worktrees', () => {
  let repo: ReturnType<typeof tempRepo>
  let baseDir: string
  let host: FakeHost
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>
  let query: ReturnType<typeof fakeQuery>

  beforeEach(async () => {
    repo = tempRepo()
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'loom-svc-')))
    host = new FakeHost()
    host.folder = repo.path
    query = fakeQuery()
    services = new LoomServices({
      database: memoryDatabase(),
      queryFn: query.queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      worktrees: new WorktreeManager(machine, new Git(machine), baseDir),
    })
    handlers = services.handlers()
    await handlers['projects.add']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
    rmSync(baseDir, { recursive: true, force: true, maxRetries: 5 })
  })

  const projectId = () => services.projects.list()[0]!.id
  const start = (branch?: string) => handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Fix it', branch })

  it('runs jobs in auto mode and opens later ones in the mode the user picks', async () => {
    await expect(handlers['settings.approvalMode']()).resolves.toBe('auto')
    await start()
    expect(query.calls[0]?.options?.permissionMode).toBe('auto')

    await handlers['settings.setApprovalMode']('acceptEdits')
    await expect(handlers['settings.approvalMode']()).resolves.toBe('acceptEdits')
    await start()
    expect(query.calls[1]?.options?.permissionMode).toBe('acceptEdits')
  })

  it('shows what is not committed yet in the project folder', async () => {
    writeFileSync(join(repo.path, 'README.md'), 'hello\nmore\n')
    const changes = await handlers['projects.changes'](projectId())
    expect(changes.map((c) => [c.path, c.status])).toEqual([['README.md', 'modified']])
  })

  it('reports whether a project is a repository', async () => {
    await expect(handlers['projects.repo'](projectId())).resolves.toEqual({ branch: 'main' })
  })

  it('starts a job on its own branch and opens its folder', async () => {
    const job = await start('app-1-fix')
    expect(job.worktree).toMatchObject({ branch: 'app-1-fix' })
    expect(existsSync(job.worktree!.root)).toBe(true)
    await handlers['jobs.openFolder'](job.id)
    expect(host.opened).toEqual([job.worktree!.path])
  })

  it('runs a job without a branch in the project folder', async () => {
    const job = await start()
    expect(job.worktree).toBeNull()
    await handlers['jobs.openFolder'](job.id)
    expect(host.opened).toEqual([repo.path])
    await expect(handlers['jobs.changes'](job.id)).rejects.toThrow('not its own worktree')
  })

  it('makes no worktree for a job that cannot start', async () => {
    await expect(handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: ' ', branch: 'x' })).rejects.toThrow()
    expect(repo.git('worktree', 'list').trim().split('\n')).toHaveLength(1)
  })

  it('shows the changes made in the worktree', async () => {
    const job = await start('changes')
    writeFileSync(join(job.worktree!.root, 'README.md'), 'hello\nagain\n')
    const changes = await handlers['jobs.changes'](job.id)
    expect(changes.map((c) => [c.path, c.additions])).toEqual([['README.md', 1]])
  })

  it('lists, reads and saves the files in a job worktree', async () => {
    const job = await start('files')
    const scope = { kind: 'job' as const, id: job.id }
    writeFileSync(join(job.worktree!.root, 'notes.md'), 'draft')
    await expect(handlers['files.list'](scope)).resolves.toEqual({ files: ['README.md', 'notes.md'], truncated: false })
    const read = await handlers['files.read'](scope, 'notes.md')
    if (read.kind !== 'text') throw new Error('expected text')
    await expect(handlers['files.write'](scope, 'notes.md', 'final', read.mtimeMs)).resolves.toMatchObject({ ok: true })
    expect(readFileSync(join(job.worktree!.root, 'notes.md'), 'utf8')).toBe('final')
  })

  it('reports a save over a file that changed on disk as a conflict', async () => {
    const job = await start('conflict')
    const scope = { kind: 'job' as const, id: job.id }
    await expect(handlers['files.write'](scope, 'README.md', 'mine', 1)).resolves.toEqual({ ok: false, reason: 'conflict' })
  })

  it('compares a file in a job worktree with where its branch started, and saves the new side', async () => {
    const job = await start('compare')
    const original = readFileSync(join(repo.path, 'README.md'), 'utf8')
    writeFileSync(join(job.worktree!.root, 'README.md'), 'edited\n')
    const sides = await handlers['compare.read']({ kind: 'job', id: job.id }, 'README.md', null)
    expect(sides.before).toEqual({ kind: 'text', text: original })
    expect(sides.after).toMatchObject({ kind: 'text', text: 'edited\n' })
    if (sides.after.kind !== 'text') throw new Error('expected text')
    const saved = await handlers['compare.save']({ kind: 'job', id: job.id }, 'README.md', 'mine\n', sides.after.mtimeMs)
    expect(saved).toMatchObject({ ok: true })
    expect(readFileSync(join(job.worktree!.root, 'README.md'), 'utf8')).toBe('mine\n')
  })

  it('compares project files with the last commit: new files have no before, deleted ones no after', async () => {
    const scope = { kind: 'project' as const, id: projectId() }
    writeFileSync(join(repo.path, 'new.txt'), 'new\n')
    await expect(handlers['compare.read'](scope, 'new.txt', null)).resolves.toMatchObject({
      before: { kind: 'missing' },
      after: { kind: 'text', text: 'new\n' },
    })
    rmSync(join(repo.path, 'README.md'))
    await expect(handlers['compare.read'](scope, 'README.md', null)).resolves.toMatchObject({
      before: { kind: 'text' },
      after: { kind: 'missing' },
    })
  })

  it('reads the before side of a renamed file from its old path', async () => {
    const original = readFileSync(join(repo.path, 'README.md'), 'utf8')
    repo.git('mv', 'README.md', 'MOVED.md')
    const sides = await handlers['compare.read']({ kind: 'project', id: projectId() }, 'MOVED.md', 'README.md')
    expect(sides.before).toEqual({ kind: 'text', text: original })
  })

  it('refuses to compare for a job without its own worktree', async () => {
    const job = await start()
    await expect(handlers['compare.read']({ kind: 'job', id: job.id }, 'README.md', null)).rejects.toThrow('own branch')
  })

  it('shows the project folder for a job without its own worktree', async () => {
    const job = await start()
    await expect(handlers['files.list']({ kind: 'job', id: job.id })).resolves.toEqual({ files: ['README.md'], truncated: false })
  })

  it("lists and reads a project's own folder", async () => {
    const scope = { kind: 'project' as const, id: projectId() }
    writeFileSync(join(repo.path, 'notes.md'), 'draft')
    await expect(handlers['files.list'](scope)).resolves.toEqual({ files: ['README.md', 'notes.md'], truncated: false })
    await expect(handlers['files.read'](scope, 'notes.md')).resolves.toMatchObject({ kind: 'text', text: 'draft' })
  })

  it('deletes a clean worktree with its job, keeping the branch', async () => {
    const job = await start('clean')
    await handlers['jobs.remove'](job.id)
    expect(existsSync(job.worktree!.root)).toBe(false)
    expect(services.jobs.get(job.id)).toBeNull()
    expect(host.questions).toEqual([])
    expect(repo.git('branch', '--list', 'clean')).toContain('clean')
  })

  it('asks before losing uncommitted work, and keeps everything on Cancel', async () => {
    const job = await start('dirty')
    writeFileSync(join(job.worktree!.root, 'wip.txt'), 'unsaved')
    host.confirmAnswer = false
    await handlers['jobs.remove'](job.id)
    expect(host.questions[0]).toContain("aren't committed")
    expect(services.jobs.get(job.id)).not.toBeNull()
    expect(existsSync(job.worktree!.root)).toBe(true)

    host.confirmAnswer = true
    await handlers['jobs.remove'](job.id)
    expect(services.jobs.get(job.id)).toBeNull()
    expect(existsSync(job.worktree!.root)).toBe(false)
  })

  it('removing a project leaves worktrees with unsaved work on disk', async () => {
    const clean = await start('a')
    const dirty = await start('b')
    writeFileSync(join(dirty.worktree!.root, 'wip.txt'), 'unsaved')
    await handlers['projects.remove'](projectId())
    expect(existsSync(clean.worktree!.root)).toBe(false)
    expect(existsSync(dirty.worktree!.root)).toBe(true)
    expect(services.jobs.list()).toEqual([])
  })
})

describe('LoomServices with linked project folders', () => {
  class FakeScanner extends RepoScanner {
    repos: string[] | null = []
    calls = 0
    override listRepos(): Promise<string[] | null> {
      this.calls++
      return Promise.resolve(this.repos)
    }
  }

  let repo: ReturnType<typeof tempRepo>
  let host: FakeHost
  let scanner: FakeScanner
  let clock: number
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>

  const projectEvents = () => host.events.filter((event) => event.type === 'projects').length

  beforeEach(async () => {
    repo = tempRepo()
    host = new FakeHost()
    host.folder = '/repos'
    scanner = new FakeScanner(machine)
    scanner.repos = [repo.path, '/repos/other']
    clock = 0
    services = new LoomServices({
      database: memoryDatabase(),
      queryFn: fakeQuery().queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      worktrees: new WorktreeManager(machine, new Git(machine), tmpdir()),
      scanner,
      now: () => clock,
    })
    handlers = services.handlers()
    await handlers['projects.linkRoot']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
  })

  it('links a folder and lists its repos as projects', async () => {
    const { projects, roots } = await handlers['projects.list']()
    expect(roots).toMatchObject([{ name: 'repos', path: '/repos', hiddenCount: 0 }])
    expect(projects.map((p) => [p.path, p.rootId])).toEqual(
      [repo.path, '/repos/other'].sort((a, b) => basename(a).localeCompare(basename(b))).map((p) => [p, roots[0]!.id]),
    )
    expect(projectEvents()).toBe(1)
  })

  it('rescan emits only when something changed', async () => {
    await services.rescan(true)
    expect(projectEvents()).toBe(1)
    scanner.repos = [...scanner.repos!, '/repos/new']
    await services.rescan(true)
    expect(projectEvents()).toBe(2)
  })

  it('rescans within 2 s are skipped', async () => {
    const before = scanner.calls
    clock = 10_000
    await services.rescan()
    clock = 10_500
    await services.rescan()
    clock = 11_500
    await services.rescan()
    expect(scanner.calls - before).toBe(1)
    clock = 12_500
    await services.rescan()
    expect(scanner.calls - before).toBe(2)
  })

  it('skips a root that is missing', async () => {
    scanner.repos = null
    await services.rescan(true)
    expect((await handlers['projects.list']()).projects).toHaveLength(2)
    expect(projectEvents()).toBe(1)
  })

  it('removing a linked repo hides it and keeps its jobs', async () => {
    const project = (await handlers['projects.list']()).projects.find((p) => p.path === repo.path)!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await handlers['projects.remove'](project.id)
    expect(services.jobs.list()).toHaveLength(1)
    const lists = await handlers['projects.list']()
    expect(lists.projects.map((p) => p.path)).toEqual(['/repos/other'])
    expect(lists.roots[0]!.hiddenCount).toBe(1)
    await handlers['projects.showHidden'](lists.roots[0]!.id)
    expect((await handlers['projects.list']()).projects).toHaveLength(2)
  })

  it("won't hide a repo while one of its jobs is running or waiting for approval", async () => {
    const project = (await handlers['projects.list']()).projects.find((p) => p.path === repo.path)!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    for (const status of ['running', 'needs-approval'] as const) {
      services.jobs.update(job.id, { status })
      await expect(handlers['projects.remove'](project.id)).rejects.toThrow('still working')
      expect((await handlers['projects.list']()).projects.map((p) => p.id)).toContain(project.id)
    }
  })

  it('unlinking keeps repos with jobs as projects of their own', async () => {
    const lists = await handlers['projects.list']()
    const project = lists.projects.find((p) => p.path === repo.path)!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await handlers['projects.unlinkRoot'](lists.roots[0]!.id)
    expect(await handlers['projects.list']()).toEqual({ projects: [{ ...project, rootId: null }], roots: [] })
  })
})
