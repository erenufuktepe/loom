import { isUtf8 } from 'node:buffer'
import type { PlatformPath } from 'node:path'
import type { FileContent, FileList } from '@shared/models'
import type { Git } from '../git/Git'
import { isUnreadable, type FileMachine } from '../machines/Machine'
import { mapLimit } from '../platform/mapLimit'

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
/** Folders read at once when walking. */
const MAX_READDIRS = 16
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules'])

/** Lists, reads and saves files inside one folder (a job's worktree or a project), never outside it. */
export class FileService {
  constructor(
    private readonly machine: FileMachine,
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
    const [info] = await Promise.all([this.machine.stat(file), this.checkLinks(root, file, path)])
    if (!info) throw Object.assign(new Error(`ENOENT: no such file or directory, ${path}`), { code: 'ENOENT' })
    // A submodule, or a repository inside this one: git lists it like a file.
    if (info.isDirectory) return { kind: 'binary' }
    if (info.size > this.limits.maxBytes) return { kind: 'too-large', size: info.size }
    const bytes = await this.machine.readFile(file)
    if (bytes.includes(0)) return { kind: 'binary' }
    return { kind: 'text', text: bytes.toString('utf8'), mtimeMs: info.mtimeMs }
  }

  /**
   * Saves only if the file still has the modified time it was read with, so Claude's edits aren't overwritten.
   * It is checked again right before writing, size too, for an edit that lands within the same clock tick.
   * The editor hands back text with plain \n, so a file with Windows line endings gets them back here.
   */
  async write(root: string, path: string, text: string, baseMtimeMs: number): Promise<{ mtimeMs: number }> {
    const file = this.resolve(root, path)
    const [current] = await Promise.all([this.machine.stat(file), this.checkLinks(root, file, path)])
    if (!current || current.mtimeMs !== baseMtimeMs) throw new FileConflictError(path)
    const before = await this.machine.readFile(file)
    if (!isUtf8(before)) throw new Error(`${path} isn't UTF-8 text, so saving it here would damage it`)
    const again = await this.machine.stat(file)
    if (!again || again.mtimeMs !== current.mtimeMs || again.size !== current.size) throw new FileConflictError(path)
    await this.machine.writeFile(file, usesCrlf(before.toString('utf8')) ? text.replace(/\r?\n/g, '\r\n') : text)
    // The next save is guarded by this time, so it must be the machine's own, never this computer's clock.
    const saved = await this.machine.stat(file)
    if (!saved) throw new Error(`Couldn't read ${path} back after saving it`)
    return { mtimeMs: saved.mtimeMs }
  }

  private resolve(root: string, path: string): string {
    const { path: p } = this.machine
    const file = p.resolve(root, path)
    const inside = p.relative(root, file)
    if (!inside || isOutside(p, inside)) throw new Error(`${path} is outside this folder`)
    return file
  }

  /** A link in the folder may point anywhere: what it leads to has to be inside too. */
  private async checkLinks(root: string, file: string, path: string): Promise<void> {
    const [realRoot, realFile] = await Promise.all([this.machine.realpath(root), this.machine.realpath(file)])
    // Missing: the caller's own check says so.
    if (realRoot === null || realFile === null) return
    if (isOutside(this.machine.path, this.machine.path.relative(realRoot, realFile))) {
      throw new Error(`${path} is a link to something outside this folder`)
    }
  }

  /** Tracked and untracked files git doesn't ignore; null when the folder isn't a repository. */
  private async gitFiles(root: string): Promise<string[] | null> {
    const [listed, gone] = await Promise.all([
      this.git.tryRun(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']),
      this.git.tryRun(root, ['ls-files', '--deleted', '-z']),
    ])
    if (listed === null) return null
    const deleted = new Set(gone?.split('\0'))
    // A repository inside this one is listed as a folder, `name/`.
    return listed.split('\0').filter((path) => path && !path.endsWith('/') && !deleted.has(path))
  }

  /** Level by level, so the folders of a level are read together. A private folder is left out. */
  private async walk(root: string): Promise<string[]> {
    const { path: p } = this.machine
    const out: string[] = []
    let level = [root]
    while (level.length > 0 && out.length <= this.limits.maxFiles) {
      const listed = await mapLimit(level, MAX_READDIRS, async (dir) => {
        // Once there are enough files the rest of the level isn't read.
        if (out.length > this.limits.maxFiles) return []
        const entries = await this.machine.readdir(dir).catch((error: unknown) => {
          if (dir === root || !isUnreadable(error)) throw error
          return []
        })
        for (const { name, kind } of entries) {
          if (kind === 'file') out.push(p.relative(root, p.join(dir, name)).split(p.sep).join('/'))
        }
        return entries
          .filter((entry) => entry.kind === 'dir' && !SKIPPED_FOLDERS.has(entry.name))
          .map((entry) => p.join(dir, entry.name))
      })
      level = listed.flat()
    }
    return out
  }
}

function isOutside(path: PlatformPath, relative: string): boolean {
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
}

/** Whether most lines end in \r\n. */
function usesCrlf(text: string): boolean {
  const crlf = text.split('\r\n').length - 1
  return crlf > 0 && crlf * 2 >= text.split('\n').length - 1
}
