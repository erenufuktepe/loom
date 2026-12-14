import type { FileContent, FileList } from '@shared/models'
import type { Git } from '../git/Git'
import type { Machine } from '../machines/Machine'

export class FileConflictError extends Error {
  constructor(path: string) {
    super(`${path} changed on disk since you opened it`)
  }
}

export interface FileLimits {
  /** Larger files aren't opened as text. */
  maxBytes: number
  /** At most this many files are listed. */
  maxFiles: number
}

const DEFAULT_LIMITS: FileLimits = { maxBytes: 2 * 1024 * 1024, maxFiles: 20_000 }
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules'])

/** Lists, reads and saves files inside one folder (a job's worktree or a project), never outside it. */
export class FileService {
  constructor(
    private readonly machine: Machine,
    private readonly git: Git,
    private readonly limits: FileLimits = DEFAULT_LIMITS,
  ) {}

  async list(root: string): Promise<FileList> {
    const all = (await this.gitFiles(root)) ?? (await this.walk(root))
    const files = [...new Set(all)].sort()
    return { files: files.slice(0, this.limits.maxFiles), truncated: files.length > this.limits.maxFiles }
  }

  async read(root: string, path: string): Promise<FileContent> {
    const file = this.resolve(root, path)
    const info = await this.machine.stat(file)
    if (!info) throw Object.assign(new Error(`ENOENT: no such file or directory, ${path}`), { code: 'ENOENT' })
    if (info.size > this.limits.maxBytes) return { kind: 'too-large', size: info.size }
    const bytes = await this.machine.readFile(file)
    if (bytes.includes(0)) return { kind: 'binary' }
    return { kind: 'text', text: bytes.toString('utf8'), mtimeMs: info.mtimeMs }
  }

  /**
   * Saves only if the file still has the modified time it was read with, so Claude's edits aren't overwritten.
   * It is checked again right before writing, size too, for an edit that lands within the same clock tick.
   */
  async write(root: string, path: string, text: string, baseMtimeMs: number): Promise<{ mtimeMs: number }> {
    const file = this.resolve(root, path)
    const current = await this.machine.stat(file)
    if (!current || current.mtimeMs !== baseMtimeMs) throw new FileConflictError(path)
    const again = await this.machine.stat(file)
    if (!again || again.mtimeMs !== current.mtimeMs || again.size !== current.size) throw new FileConflictError(path)
    await this.machine.writeFile(file, text)
    // The next save is guarded by this time, so it must be the machine's own, never this computer's clock.
    const saved = await this.machine.stat(file)
    if (!saved) throw new Error(`Couldn't read ${path} back after saving it`)
    return { mtimeMs: saved.mtimeMs }
  }

  private resolve(root: string, path: string): string {
    const { path: p } = this.machine
    const file = p.resolve(root, path)
    const inside = p.relative(root, file)
    if (!inside || inside.startsWith('..') || p.isAbsolute(inside)) throw new Error(`${path} is outside this folder`)
    return file
  }

  /** Tracked and untracked files git doesn't ignore; null when the folder isn't a repository. */
  private async gitFiles(root: string): Promise<string[] | null> {
    const listed = await this.git.tryRun(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    if (listed === null) return null
    const deleted = new Set((await this.git.run(root, ['ls-files', '--deleted', '-z'])).split('\0'))
    return listed.split('\0').filter((path) => path && !deleted.has(path))
  }

  private async walk(root: string, dir = root, out: string[] = []): Promise<string[]> {
    for (const entry of await this.machine.readdir(dir)) {
      if (out.length > this.limits.maxFiles) break
      const full = this.machine.path.join(dir, entry.name)
      if (entry.kind === 'dir') {
        if (!SKIPPED_FOLDERS.has(entry.name)) await this.walk(root, full, out)
      } else if (entry.kind === 'file') {
        out.push(this.machine.path.relative(root, full).split(this.machine.path.sep).join('/'))
      }
    }
    return out
  }
}
