import type { FileChange, FileSide, RepoInfo, Worktree } from '@shared/models'
import { DiffParser } from './DiffParser'
import type { FileMachine } from '../machines/Machine'
import { mapLimit } from '../platform/mapLimit'
import type { Git } from './Git'

const MAX_UNTRACKED_FILES = 300
const MAX_UNTRACKED_BYTES = 1024 * 1024
/** Files read at once: on another machine each is a command of its own. */
const MAX_READS = 16
/** git's empty tree: the base for a repository with no commits yet. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/** The format DiffParser reads, whatever the user's `diff.*` settings are (mnemonicPrefix, noprefix, submodule). */
const DIFF_FORMAT = ['--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--submodule=short']
/** New files count whatever `status.showUntrackedFiles` says: they would be lost with a worktree. */
const STATUS = ['status', '--porcelain', '--untracked-files=normal']

/**
 * One git worktree per isolated job, on its own branch, in Loom's data folder,
 * so the user's checkout is never touched. Branches are kept when a job goes.
 */
export class WorktreeManager {
  private readonly parser = new DiffParser()
  /** Folders being created and their repository, so a double click can't have one attempt clean up the other's. */
  private readonly creating = new Map<string, string>()

  constructor(
    private readonly machine: FileMachine,
    private readonly git: Git,
    private readonly baseDir: string,
    /** Larger old versions aren't shown as text. */
    private readonly maxOriginalBytes = 2 * 1024 * 1024,
  ) {}

  async repoInfo(path: string): Promise<RepoInfo | null> {
    const inside = await this.git.tryRun(path, ['rev-parse', '--is-inside-work-tree'])
    if (inside?.trim() !== 'true') return null
    const [branch, status] = await Promise.all([
      this.git.tryRun(path, ['symbolic-ref', '--short', '-q', 'HEAD']),
      this.git.tryRun(path, STATUS),
    ])
    return { branch: branch?.trim() || null, changed: status?.split('\n').filter((line) => line.trim()).length ?? 0 }
  }

  async create(projectPath: string, branch: string): Promise<Worktree> {
    const name = branch.trim()
    if (!(await this.repoInfo(projectPath))) throw new Error('This project is not in a git repository')
    if ((await this.git.tryRun(projectPath, ['check-ref-format', '--branch', name])) === null) {
      throw new Error(`"${name}" is not a valid branch name`)
    }
    const top = (await this.git.run(projectPath, ['rev-parse', '--show-toplevel'])).trim()
    const subdir = (await this.git.run(projectPath, ['rev-parse', '--show-prefix'])).trim()
    const head = await this.git.tryRun(projectPath, ['rev-parse', '--verify', '-q', 'HEAD'])
    if (!head) throw new Error('The repository has no commits yet')

    const root = await this.claimRoot(projectPath, top, name)
    try {
      const baseRef = await this.addWorktree(projectPath, name, root, head.trim())
      return { root, path: subdir ? this.machine.path.join(root, subdir) : root, branch: name, baseRef }
    } finally {
      this.creating.delete(root)
    }
  }

  /** `<repo>/<branch>` under the base folder, marked as being created; `<repo>-2` when another repo has that one. */
  private async claimRoot(projectPath: string, top: string, name: string): Promise<string> {
    const { path } = this.machine
    const repo = await this.repository(projectPath)
    const folder = path.join(this.baseDir, safeName(path.basename(top)))
    const same = (other: string | null) => other !== null && repo !== null && path.relative(repo, other) === ''
    for (let count = 1; ; count++) {
      const root = path.join(count === 1 ? folder : `${folder}-${count}`, safeName(name))
      const claimedBy = this.creating.get(root)
      if (claimedBy !== undefined) {
        if (same(claimedBy)) throw new Error(`The worktree for ${name} is already being created`)
        continue
      }
      this.creating.set(root, repo ?? '')
      try {
        if (!(await this.exists(root))) return root
        const owner = (await this.isWorktree(root)) ? await this.repository(root) : null
        if (owner === null || same(owner)) throw new Error(`There is already a worktree folder for ${name}: ${root}`)
      } catch (error) {
        this.creating.delete(root)
        throw error
      }
      this.creating.delete(root)
    }
  }

  /** The repository's own git folder, which its worktrees share. */
  private async repository(cwd: string): Promise<string | null> {
    const dir = await this.git.tryRun(cwd, ['rev-parse', '--git-common-dir'])
    return dir && this.machine.realpath(this.machine.path.resolve(cwd, dir.trim()))
  }

  /** Returns the commit the branch's changes count from. */
  private async addWorktree(projectPath: string, name: string, root: string, head: string): Promise<string> {
    const exists = (await this.git.tryRun(projectPath, ['rev-parse', '--verify', '-q', `refs/heads/${name}`])) !== null
    let baseRef = head
    if (exists) {
      // A branch that shares no history with HEAD has no merge base: its changes count from its own tip.
      const base =
        (await this.git.tryRun(projectPath, ['merge-base', 'HEAD', `refs/heads/${name}`])) ??
        (await this.git.run(projectPath, ['rev-parse', `refs/heads/${name}`]))
      baseRef = base.trim()
    }
    // git still lists a worktree whose folder was deleted by hand, and refuses to use its path or branch again.
    await this.forget(projectPath, root)
    try {
      await this.git.run(projectPath, ['worktree', 'add', ...(exists ? [root, name] : ['-b', name, root, 'HEAD'])])
    } catch (error) {
      // A failed checkout or post-checkout hook can leave the folder and the new branch behind, blocking a retry.
      await this.remove(projectPath, { root, path: root, branch: name, baseRef }, true).catch(() => undefined)
      if (!exists) await this.git.tryRun(projectPath, ['branch', '-D', '--', name]).catch(() => undefined)
      throw error
    }
    return baseRef
  }

  /** Whether deleting it could lose work. A folder git no longer knows as a worktree can't be checked, so it counts. */
  async isDirty(worktree: Worktree): Promise<boolean> {
    if (!(await this.exists(worktree.root))) return false
    if (!(await this.isWorktree(worktree.root))) return true
    if ((await this.git.run(worktree.root, STATUS)).trim().length > 0) return true
    return this.hasUnpushedSubmodules(worktree.root)
  }

  /** Removes the folder and git's record of it; the branch stays. */
  async remove(projectPath: string, worktree: Worktree, force: boolean): Promise<void> {
    const { root } = worktree
    if (!(await this.exists(root))) return this.forget(projectPath, root)
    if (!force && !(await this.isWorktree(root))) throw new Error(`git no longer knows the worktree ${root}`)
    try {
      await this.removeWorktree(projectPath, root, force)
    } catch (error) {
      if (!(await this.exists(root))) return
      // git drops its record even when it can't delete the whole folder (a program still has it open on Windows), and
      // then refuses to touch the rest. The rest goes here, or the job could never be deleted.
      if (!this.isOurs(root) || (await this.isWorktree(root))) throw error
      await this.machine.removeDir(root).catch((reason: unknown) => {
        const why = reason instanceof Error ? reason.message : String(reason)
        throw new Error(`Couldn't delete the worktree folder ${root}. A program may still be using it. ${why}`)
      })
    }
  }

  private async removeWorktree(projectPath: string, root: string, force: boolean): Promise<void> {
    const args = ['-c', 'core.longpaths=true', 'worktree', 'remove']
    try {
      await this.git.run(projectPath, [...args, ...(force ? ['--force'] : []), root])
    } catch (error) {
      // Without --force git refuses a worktree whose submodules are checked out, clean or not.
      if (force || !(await this.isWorktree(root)) || !(await this.hasSubmodules(root))) throw error
      if (await this.isDirty({ root, path: root, branch: '', baseRef: '' })) throw error
      await this.git.run(projectPath, [...args, '--force', root])
    }
  }

  /** Drops git's record of a worktree whose folder is gone; other worktrees (on an unplugged drive, say) keep theirs. */
  private async forget(projectPath: string, root: string): Promise<void> {
    // The repository itself was deleted, records and all.
    if (!(await this.exists(projectPath))) return
    await this.git.tryRun(projectPath, ['worktree', 'remove', '--force', root])
  }

  /** The top of a working tree, not just a folder inside some other repository. */
  private async isWorktree(root: string): Promise<boolean> {
    const prefix = await this.git.tryRun(root, ['rev-parse', '--show-prefix'])
    return prefix !== null && prefix.trim() === ''
  }

  private hasSubmodules(root: string): Promise<boolean> {
    return this.exists(this.machine.path.join(root, '.gitmodules'))
  }

  /** A worktree's submodules have their own clones, deleted with it: commits only there would be lost. */
  private async hasUnpushedSubmodules(root: string): Promise<boolean> {
    if (!(await this.hasSubmodules(root))) return false
    const list = 'git rev-list -n 1 HEAD --branches --not --remotes'
    return (await this.git.run(root, ['submodule', 'foreach', '--quiet', '--recursive', list])).trim().length > 0
  }

  private isOurs(root: string): boolean {
    const { path } = this.machine
    const inside = path.relative(this.baseDir, root)
    return inside !== '' && inside !== '..' && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)
  }

  /** Everything that differs from where the branch started: commits, edits and new files. */
  async changes(worktree: Worktree): Promise<FileChange[]> {
    if (!(await this.exists(worktree.root))) throw new Error(`The worktree folder is gone: ${worktree.root}`)
    return this.diffAgainst(worktree.root, worktree.baseRef)
  }

  /** What isn't committed yet in the project's repository: edits, staged changes and new files, against HEAD. */
  async projectChanges(projectPath: string): Promise<FileChange[]> {
    const { root, ref } = await this.projectBase(projectPath)
    return this.diffAgainst(root, ref)
  }

  /** The repository root a project's changes are read from, and the commit they're against. */
  async projectBase(projectPath: string): Promise<{ root: string; ref: string }> {
    if (!(await this.repoInfo(projectPath))) throw new Error('This project is not in a git repository')
    const root = (await this.git.run(projectPath, ['rev-parse', '--show-toplevel'])).trim()
    const head = await this.git.tryRun(root, ['rev-parse', '--verify', '-q', 'HEAD'])
    return { root, ref: head?.trim() || EMPTY_TREE }
  }

  /** A file as it was at `ref` in the repository at `root`: the "before" side of a comparison. */
  async original(root: string, ref: string, path: string): Promise<FileSide> {
    const object = `${ref}:${path}`
    const size = await this.git.tryRun(root, ['cat-file', '-s', object])
    if (size === null) return { kind: 'missing' }
    if (Number(size.trim()) > this.maxOriginalBytes) return { kind: 'too-large' }
    // Null for a folder where a file is now.
    const text = await this.git.tryRun(root, ['cat-file', 'blob', object])
    if (text === null) return { kind: 'missing' }
    return text.includes('\0') ? { kind: 'binary' } : { kind: 'text', text }
  }

  /** The working tree of `cwd` against `ref`, plus untracked files read directly. */
  private async diffAgainst(cwd: string, ref: string): Promise<FileChange[]> {
    const [diff, others] = await Promise.all([
      this.git.run(cwd, ['diff', ...DIFF_FORMAT, '--find-renames', ref, '--']),
      this.git.run(cwd, ['ls-files', '--others', '--exclude-standard', '-z']),
    ])
    const tracked = this.parser.parse(diff)
    const untrackedPaths = others
      .split('\0')
      .filter(Boolean)
      .slice(0, MAX_UNTRACKED_FILES)
    const untracked = await mapLimit(untrackedPaths, MAX_READS, async (path) =>
      this.parser.untracked(path, await this.readSmall(this.machine.path.join(cwd, path))),
    )
    return [...tracked, ...untracked].sort((a, b) => a.path.localeCompare(b.path))
  }

  private async exists(path: string): Promise<boolean> {
    return (await this.machine.stat(path)) !== null
  }

  private async readSmall(file: string): Promise<Buffer | null> {
    try {
      const info = await this.machine.stat(file)
      return !info || info.size > MAX_UNTRACKED_BYTES ? null : await this.machine.readFile(file)
    } catch {
      return null
    }
  }
}

function safeName(name: string): string {
  return name.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[-.]+/, '') || 'worktree'
}
