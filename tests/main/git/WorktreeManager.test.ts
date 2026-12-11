import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Git } from '../../../src/main/git/Git'
import { WorktreeManager } from '../../../src/main/git/WorktreeManager'
import { tempRepo } from '../../fixtures'

describe('WorktreeManager', () => {
  let repo: ReturnType<typeof tempRepo>
  let baseDir: string
  let manager: WorktreeManager

  beforeEach(() => {
    repo = tempRepo({ 'README.md': 'hello\n', 'app/main.ts': 'export const a = 1\n' })
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'loom-wt-')))
    manager = new WorktreeManager(new Git(), baseDir)
  })

  afterEach(() => {
    repo.cleanup()
    rmSync(baseDir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('tells git repositories apart from plain folders', async () => {
    expect(await manager.repoInfo(repo.path)).toEqual({ branch: 'main' })
    const plain = mkdtempSync(join(tmpdir(), 'loom-plain-'))
    expect(await manager.repoInfo(plain)).toBeNull()
    rmSync(plain, { recursive: true, force: true })
  })

  it('creates a branch in its own folder and leaves the checkout alone', async () => {
    const worktree = await manager.create(repo.path, 'app-1-fix-login')
    expect(worktree.branch).toBe('app-1-fix-login')
    expect(worktree.root.startsWith(baseDir)).toBe(true)
    expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toBe('hello\n')
    expect(worktree.baseRef).toBe(repo.git('rev-parse', 'HEAD').trim())
    expect(repo.git('branch', '--show-current').trim()).toBe('main')
  })

  it('opens the same subfolder when the project is part of a repo', async () => {
    const worktree = await manager.create(join(repo.path, 'app'), 'sub')
    expect(existsSync(join(worktree.path, 'main.ts'))).toBe(true)
  })

  it('reuses a branch that already exists, from where it left main', async () => {
    repo.git('branch', 'existing')
    const worktree = await manager.create(repo.path, 'existing')
    expect(worktree.baseRef).toBe(repo.git('rev-parse', 'main').trim())
  })

  it('refuses bad branch names and non-repos', async () => {
    await expect(manager.create(repo.path, 'bad..name')).rejects.toThrow('not a valid branch name')
    const plain = mkdtempSync(join(tmpdir(), 'loom-plain-'))
    await expect(manager.create(plain, 'x')).rejects.toThrow('not in a git repository')
    rmSync(plain, { recursive: true, force: true })
  })

  it('lists commits, edits, deletions and new files against the base', async () => {
    const worktree = await manager.create(repo.path, 'work')
    const git = (...args: string[]) => new Git().run(worktree.root, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args])
    writeFileSync(join(worktree.root, 'README.md'), 'hello\nworld\n')
    await git('commit', '-qam', 'committed edit')
    writeFileSync(join(worktree.root, 'app/main.ts'), 'export const a = 2\n')
    rmSync(join(worktree.root, 'README.md'))
    mkdirSync(join(worktree.root, 'docs'))
    writeFileSync(join(worktree.root, 'docs/new.md'), '# New\n')

    const changes = await manager.changes(worktree)
    expect(changes.map((c) => [c.path, c.status, c.additions, c.deletions])).toEqual([
      ['app/main.ts', 'modified', 1, 1],
      ['docs/new.md', 'added', 1, 0],
      ['README.md', 'deleted', 0, 1],
    ])
  })

  it('knows when a worktree has unsaved work, and removes it but keeps the branch', async () => {
    const worktree = await manager.create(repo.path, 'tidy')
    expect(await manager.isDirty(worktree)).toBe(false)
    writeFileSync(join(worktree.root, 'scratch.txt'), 'x')
    expect(await manager.isDirty(worktree)).toBe(true)

    await expect(manager.remove(repo.path, worktree, false)).rejects.toThrow()
    await manager.remove(repo.path, worktree, true)
    expect(existsSync(worktree.root)).toBe(false)
    expect(repo.git('branch', '--list', 'tidy').trim()).toContain('tidy')
  })

  it('cleans up git records when the folder was already deleted by hand', async () => {
    const worktree = await manager.create(repo.path, 'gone')
    rmSync(worktree.root, { recursive: true, force: true })
    await manager.remove(repo.path, worktree, false)
    expect(repo.git('worktree', 'list')).not.toContain('gone')
    await expect(manager.changes(worktree)).rejects.toThrow('worktree folder is gone')
  })
})
