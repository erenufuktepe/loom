import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Git } from '../../../src/main/git/Git'
import { WorktreeManager } from '../../../src/main/git/WorktreeManager'
import type { Worktree } from '@shared/models'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import { tempRepo } from '../../fixtures'

const machine = new LocalMachine()

describe('WorktreeManager', () => {
  let repo: ReturnType<typeof tempRepo>
  let baseDir: string
  let manager: WorktreeManager

  beforeEach(() => {
    repo = tempRepo({ 'README.md': 'hello\n', 'app/main.ts': 'export const a = 1\n' })
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'loom-wt-')))
    manager = new WorktreeManager(machine, new Git(machine), baseDir)
  })

  afterEach(() => {
    repo.cleanup()
    rmSync(baseDir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('tells git repositories apart from plain folders', async () => {
    expect(await manager.repoInfo(repo.path)).toEqual({ branch: 'main', changed: 0 })
    const plain = mkdtempSync(join(tmpdir(), 'loom-plain-'))
    expect(await manager.repoInfo(plain)).toBeNull()
    rmSync(plain, { recursive: true, force: true })
  })

  it('counts uncommitted files, untracked ones included', async () => {
    writeFileSync(join(repo.path, 'new.txt'), 'new')
    writeFileSync(join(repo.path, 'other.txt'), 'other')
    expect(await manager.repoInfo(repo.path)).toEqual({ branch: 'main', changed: 2 })
  })

  it('creates a branch in its own folder and leaves the checkout alone', async () => {
    const worktree = await manager.create(repo.path, 'app-1-fix-login')
    expect(worktree.branch).toBe('app-1-fix-login')
    expect(worktree.root.startsWith(baseDir)).toBe(true)
    expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toBe('hello\n')
    expect(worktree.baseRef).toBe(repo.git('rev-parse', 'HEAD').trim())
    expect(repo.git('branch', '--show-current').trim()).toBe('main')
  })

  it('gives a second repo of the same name its own folder for the same branch', async () => {
    const other = join(baseDir, 'elsewhere', basename(repo.path))
    mkdirSync(join(baseDir, 'elsewhere'))
    execFileSync('git', ['clone', '-q', repo.path, other], { windowsHide: true })
    // At once, as well as one after the other.
    const [first, second] = await Promise.all([manager.create(repo.path, 'fix'), manager.create(other, 'fix')])
    expect(first.root).not.toBe(second.root)
    expect([first, second].map((worktree) => basename(join(worktree.root, '..'))).sort()).toEqual(
      [basename(repo.path), `${basename(repo.path)}-2`].sort(),
    )
    await expect(manager.create(repo.path, 'fix')).rejects.toThrow('already a worktree folder')
    await expect(manager.create(other, 'fix')).rejects.toThrow('already a worktree folder')
    await manager.remove(other, second, false)
    expect([existsSync(first.root), existsSync(second.root)]).toEqual([true, false])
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
    const git = (...args: string[]) => new Git(machine).run(worktree.root, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args])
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

  it('has nothing to clean up when the repository is gone too', async () => {
    const worktree = await manager.create(repo.path, 'gone')
    rmSync(worktree.root, { recursive: true, force: true })
    rmSync(repo.path, { recursive: true, force: true, maxRetries: 5 })
    expect(await manager.isDirty(worktree)).toBe(false)
    await expect(manager.remove(repo.path, worktree, false)).resolves.toBeUndefined()
  })

  describe('original', () => {
    it('reads a file as it was at a commit, whatever is on disk now', async () => {
      writeFileSync(join(repo.path, 'README.md'), 'changed\n')
      await expect(manager.original(repo.path, 'HEAD', 'README.md')).resolves.toEqual({ kind: 'text', text: 'hello\n' })
    })

    it('reads files in subfolders', async () => {
      await expect(manager.original(repo.path, 'HEAD', 'app/main.ts')).resolves.toEqual({
        kind: 'text',
        text: 'export const a = 1\n',
      })
    })

    it('says missing for a file the commit does not have', async () => {
      await expect(manager.original(repo.path, 'HEAD', 'new.txt')).resolves.toEqual({ kind: 'missing' })
    })

    it('says missing for a folder where a file is now', async () => {
      await expect(manager.original(repo.path, 'HEAD', 'app')).resolves.toEqual({ kind: 'missing' })
    })

    it('does not return binary or large files as text', async () => {
      const small = new WorktreeManager(machine, new Git(machine), baseDir, 16)
      writeFileSync(join(repo.path, 'big.txt'), 'x'.repeat(17))
      writeFileSync(join(repo.path, 'bin.dat'), Buffer.from([1, 0, 2]))
      repo.git('add', '-A')
      repo.git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'more')
      await expect(small.original(repo.path, 'HEAD', 'big.txt')).resolves.toEqual({ kind: 'too-large' })
      await expect(small.original(repo.path, 'HEAD', 'bin.dat')).resolves.toEqual({ kind: 'binary' })
    })
  })

  describe('projectChanges', () => {
    it('lists uncommitted edits, staged changes and new files in the project folder', async () => {
      writeFileSync(join(repo.path, 'README.md'), 'hello\nagain\n')
      writeFileSync(join(repo.path, 'app/main.ts'), 'export const a = 2\n')
      repo.git('add', 'app/main.ts')
      writeFileSync(join(repo.path, 'new.txt'), 'new\n')
      const changes = await manager.projectChanges(repo.path)
      expect(changes.map((c) => [c.path, c.status])).toEqual([
        ['app/main.ts', 'modified'],
        ['new.txt', 'added'],
        ['README.md', 'modified'],
      ])
    })

    it('is empty when everything is committed', async () => {
      await expect(manager.projectChanges(repo.path)).resolves.toEqual([])
    })

    it('uses paths from the repository root for a project in a subfolder', async () => {
      writeFileSync(join(repo.path, 'app/main.ts'), 'export const a = 3\n')
      const changes = await manager.projectChanges(join(repo.path, 'app'))
      expect(changes.map((c) => c.path)).toEqual(['app/main.ts'])
    })

    it('shows every file as new in a repository with no commits', async () => {
      const fresh = realpathSync(mkdtempSync(join(tmpdir(), 'loom-fresh-')))
      try {
        await new Git(machine).run(fresh, ['init', '-q'])
        writeFileSync(join(fresh, 'a.txt'), 'a\n')
        const changes = await manager.projectChanges(fresh)
        expect(changes.map((c) => [c.path, c.status])).toEqual([['a.txt', 'added']])
      } finally {
        rmSync(fresh, { recursive: true, force: true, maxRetries: 5 })
      }
    })

    it('refuses a folder that is not a repository', async () => {
      await expect(manager.projectChanges(baseDir)).rejects.toThrow('not in a git repository')
    })
  })

  describe('with unusual git settings', () => {
    it('counts new files as unsaved work even when git status is set to hide them', async () => {
      const worktree = await manager.create(repo.path, 'quiet')
      repo.git('config', 'status.showUntrackedFiles', 'no')
      writeFileSync(join(worktree.root, 'only-copy.txt'), 'x')
      expect(await manager.isDirty(worktree)).toBe(true)
      expect((await manager.repoInfo(worktree.root))?.changed).toBe(1)
    })

    it('reads paths whatever prefixes the diff is set to use', async () => {
      writeFileSync(join(repo.path, 'README.md'), 'changed\n')
      for (const setting of ['diff.mnemonicPrefix', 'diff.noprefix']) {
        repo.git('config', setting, 'true')
        expect((await manager.projectChanges(repo.path)).map((c) => c.path)).toEqual(['README.md'])
      }
    })

    it('never rewrites the index just to look at the status', async () => {
      const index = join(repo.path, '.git', 'index')
      // A new modified time with the same content makes a plain `git status` refresh the index.
      utimesSync(join(repo.path, 'README.md'), new Date(1_600_000_000_000), new Date(1_600_000_000_000))
      utimesSync(index, new Date(1_700_000_000_000), new Date(1_700_000_000_000))
      await manager.repoInfo(repo.path)
      expect(statSync(index).mtimeMs).toBe(1_700_000_000_000)
    })
  })

  describe('leftovers', () => {
    describe('with a checked out submodule', () => {
      let library: ReturnType<typeof tempRepo>
      let worktree: Worktree

      beforeEach(async () => {
        library = tempRepo({ 'lib.txt': 'lib\n' })
        repo.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.path, 'vendor')
        repo.git('commit', '-qm', 'submodule')
        worktree = await manager.create(repo.path, 'subs')
        repo.git('-C', worktree.root, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init')
      })
      afterEach(() => library.cleanup())

      it('removes a clean worktree, which git alone refuses', async () => {
        expect(await manager.isDirty(worktree)).toBe(false)
        await manager.remove(repo.path, worktree, false)
        expect(existsSync(worktree.root)).toBe(false)
      }, 20_000)

      it('counts edits, and commits only the submodule has, as unsaved work', async () => {
        const vendor = join(worktree.root, 'vendor')
        writeFileSync(join(vendor, 'lib.txt'), 'mine\n')
        expect(await manager.isDirty(worktree)).toBe(true)
        await expect(manager.remove(repo.path, worktree, false)).rejects.toThrow()
        repo.git('-C', vendor, 'commit', '-qam', 'mine')
        repo.git('-C', worktree.root, 'commit', '-qam', 'bump')
        expect(repo.git('-C', worktree.root, 'status', '--porcelain')).toBe('')
        expect(await manager.isDirty(worktree)).toBe(true)
        await expect(manager.remove(repo.path, worktree, false)).rejects.toThrow()
        expect(existsSync(join(vendor, 'lib.txt'))).toBe(true)
      }, 20_000)
    })

    it('deletes a folder a process is just leaving', async () => {
      const worktree = await manager.create(repo.path, 'busy')
      // On Windows a folder that is a process's working folder can't be deleted until it exits.
      const child = spawn(process.execPath, ['-e', 'console.log("up"); setTimeout(() => {}, 1500)'], { cwd: worktree.root })
      await new Promise((resolve) => child.stdout.once('data', resolve))
      await manager.remove(repo.path, worktree, false)
      expect(existsSync(worktree.root)).toBe(false)
      expect(repo.git('worktree', 'list')).not.toContain('busy')
    }, 20_000)

    it('asks before, then deletes, a folder git no longer knows', async () => {
      const worktree = await manager.create(repo.path, 'half')
      rmSync(join(worktree.root, '.git'))
      expect(await manager.isDirty(worktree)).toBe(true)
      await expect(manager.remove(repo.path, worktree, false)).rejects.toThrow('no longer knows')
      await manager.remove(repo.path, worktree, true)
      expect(existsSync(worktree.root)).toBe(false)
    })

    it('never deletes a folder outside its own that is not a worktree', async () => {
      const other = realpathSync(mkdtempSync(join(tmpdir(), 'loom-other-')))
      const worktree = { root: other, path: other, branch: 'x', baseRef: 'HEAD' }
      await expect(manager.remove(repo.path, worktree, true)).rejects.toThrow()
      expect(existsSync(other)).toBe(true)
      rmSync(other, { recursive: true, force: true })
    })

    it('makes a worktree again after its folder was deleted by hand', async () => {
      const first = await manager.create(repo.path, 'again')
      rmSync(first.root, { recursive: true, force: true })
      const second = await manager.create(repo.path, 'again')
      expect(existsSync(join(second.root, 'README.md'))).toBe(true)
    })

    it('leaves nothing behind when the checkout hook fails', async () => {
      mkdirSync(join(repo.path, '.git', 'hooks'), { recursive: true })
      writeFileSync(join(repo.path, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho no lfs >&2\nexit 2\n', { mode: 0o755 })
      await expect(manager.create(repo.path, 'hooked')).rejects.toThrow('no lfs')
      expect(repo.git('branch', '--list', 'hooked')).toBe('')
      rmSync(join(repo.path, '.git', 'hooks', 'post-checkout'))
      await expect(manager.create(repo.path, 'hooked')).resolves.toMatchObject({ branch: 'hooked' })
    })

    it('makes one worktree when asked twice at once', async () => {
      const results = await Promise.allSettled([manager.create(repo.path, 'twice'), manager.create(repo.path, 'twice')])
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(existsSync(join(baseDir, basename(repo.path), 'twice', 'README.md'))).toBe(true)
    })

    it('opens a branch that shares no history with the checkout', async () => {
      repo.git('checkout', '-q', '--orphan', 'pages')
      repo.git('commit', '-qm', 'pages')
      const tip = repo.git('rev-parse', 'HEAD').trim()
      repo.git('checkout', '-q', 'main')
      await expect(manager.create(repo.path, 'pages')).resolves.toMatchObject({ baseRef: tip })
    })

    it('gives branches with other letters folders of their own', async () => {
      const first = await manager.create(repo.path, 'çöz')
      const second = await manager.create(repo.path, 'şük')
      expect(first.root).not.toBe(second.root)
    })
  })
})
