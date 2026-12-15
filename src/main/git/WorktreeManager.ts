import type { FileChange, FileSide, RepoInfo, Worktree } from '@shared/models'
import { DiffParser } from './DiffParser'
import type { Machine } from '../machines/Machine'
import type { Git } from './Git'

const MAX_UNTRACKED_FILES = 300
const MAX_UNTRACKED_BYTES = 1024 * 1024
/** git's empty tree: the base for a repository with no commits yet. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/**
 * One git worktree per isolated job, on its own branch, in Loom's data folder,
 * so the user's checkout is never touched. Branches are kept when a job goes.
 */
export class WorktreeManager {
  private readonly parser = new DiffParser()

  constructor(
    private readonly machine: Machine,
    private readonly git: Git,
    private readonly baseDir: string,
    /** Larger old versions aren't shown as text. */
    private readonly maxOriginalBytes = 2 * 1024 * 1024,
  ) {}

  async repoInfo(path: string): Promise<RepoInfo | null> {
    const inside = await this.git.tryRun(path, ['rev-parse', '--is-inside-work-tree'])
    if (inside?.trim() !== 'true') return null
    const branch = await this.git.tryRun(path, ['symbolic-ref', '--short', '-q', 'HEAD'])
    const status = await this.git.tryRun(path, ['status', '--porcelain'])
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

    const root = this.machine.path.join(this.baseDir, safeName(this.machine.path.basename(top)), safeName(name))
    if (await this.exists(root)) throw new Error(`There is already a worktree folder for ${name}: ${root}`)

    const exists = (await this.git.tryRun(projectPath, ['rev-parse', '--verify', '-q', `refs/heads/${name}`])) !== null
    let baseRef = head.trim()
    if (exists) {
      await this.git.run(projectPath, ['worktree', 'add', root, name])
      baseRef = (await this.git.run(projectPath, ['merge-base', 'HEAD', name])).trim()
    } else {
      await this.git.run(projectPath, ['worktree', 'add', '-b', name, root, 'HEAD'])
    }
    return { root, path: subdir ? this.machine.path.join(root, subdir) : root, branch: name, baseRef }
  }

  async isDirty(worktree: Worktree): Promise<boolean> {
    if (!(await this.exists(worktree.root))) return false
    return (await this.git.run(worktree.root, ['status', '--porcelain'])).trim().length > 0
  }

  /** Removes the folder and git's record of it; the branch stays. */
  async remove(projectPath: string, worktree: Worktree, force: boolean): Promise<void> {
    if (await this.exists(worktree.root)) {
      await this.git.run(projectPath, ['worktree', 'remove', ...(force ? ['--force'] : []), worktree.root])
    } else {
      await this.git.tryRun(projectPath, ['worktree', 'prune'])
    }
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
    const text = await this.git.run(root, ['cat-file', 'blob', object])
    return text.includes('\0') ? { kind: 'binary' } : { kind: 'text', text }
  }

  /** The working tree of `cwd` against `ref`, plus untracked files read directly. */
  private async diffAgainst(cwd: string, ref: string): Promise<FileChange[]> {
    const diff = await this.git.run(cwd, ['diff', '--no-color', '--no-ext-diff', '--find-renames', ref, '--'])
    const tracked = this.parser.parse(diff)
    const untrackedPaths = (await this.git.run(cwd, ['ls-files', '--others', '--exclude-standard', '-z']))
      .split('\0')
      .filter(Boolean)
      .slice(0, MAX_UNTRACKED_FILES)
    const untracked = await Promise.all(
      untrackedPaths.map(async (path) => this.parser.untracked(path, await this.readSmall(this.machine.path.join(cwd, path)))),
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
  return name.replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '') || 'worktree'
}
