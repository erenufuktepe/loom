import type { PlatformPath } from 'node:path'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'

export interface DirEntry {
  name: string
  kind: 'file' | 'dir' | 'other'
}

export interface FileInfo {
  size: number
  mtimeMs: number
  isDirectory: boolean
}

export interface MachineSpawnOptions {
  cwd?: string
  env: Record<string, string | undefined>
  signal?: AbortSignal
}

const NO_ACCESS: unknown[] = ['EACCES', 'EPERM', 3]
const MISSING: unknown[] = ['ENOENT', 'ENOTDIR', 2]

/** One folder that is private or gone (Node's error codes, and SFTP's), as opposed to the connection failing. */
export function isUnreadable(error: unknown): boolean {
  const { code } = error as { code?: unknown }
  return NO_ACCESS.includes(code) || MISSING.includes(code)
}

/** A computer Loom works on: this one, or a remote workspace. All file and command access goes through it. */
export interface Machine {
  /** Host id; null for this computer. */
  readonly hostId: string | null
  /** Path functions for this machine's own path style. */
  readonly path: PlatformPath
  /** Runs a CLI and resolves with its UTF-8 stdout; rejects with `CommandError` on failure, like `runCommand`. */
  exec(command: string, args: string[], cwd?: string): Promise<string>
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, content: string | Buffer): Promise<void>
  /** Null when the path is missing. */
  stat(path: string): Promise<FileInfo | null>
  readdir(path: string): Promise<DirEntry[]>
  homeDir(): Promise<string>
}

/** A machine whose folders Loom shows, edits and deletes, not just reads. */
export interface FileMachine extends Machine {
  /** The path with every symlink resolved; null when it is missing. */
  realpath(path: string): Promise<string | null>
  /** Deletes a folder and everything in it. */
  removeDir(path: string): Promise<void>
}

/** A machine that can also start a long-running process (Claude Code) with piped stdio. */
export interface ProcessMachine extends Machine {
  spawn(command: string, args: string[], options: MachineSpawnOptions): SpawnedProcess
}
