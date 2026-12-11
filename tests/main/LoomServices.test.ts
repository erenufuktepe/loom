import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LoomServices } from '../../src/main/LoomServices'
import { Git } from '../../src/main/git/Git'
import { WorktreeManager } from '../../src/main/git/WorktreeManager'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'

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
      worktrees: new WorktreeManager(new Git(), baseDir),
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
