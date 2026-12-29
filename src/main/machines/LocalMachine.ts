import { spawn } from 'node:child_process'
import { realpath } from 'node:fs'
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import { runCommand } from '../platform/runCommand'
import type { DirEntry, FileInfo, FileMachine, MachineSpawnOptions, ProcessMachine } from './Machine'

// Not fs/promises' realpath: the native call it makes fails on some Windows RAM and network drives.
const resolveLinks = promisify(realpath)

/** This computer: the node:fs and child_process behaviour Loom always had. */
export class LocalMachine implements ProcessMachine, FileMachine {
  readonly hostId = null
  readonly path = path

  exec(command: string, args: string[], cwd?: string): Promise<string> {
    return runCommand(command, args, cwd)
  }

  readFile(file: string): Promise<Buffer> {
    return readFile(file)
  }

  writeFile(file: string, content: string | Buffer): Promise<void> {
    return writeFile(file, content, 'utf8')
  }

  async stat(file: string): Promise<FileInfo | null> {
    try {
      const info = await stat(file)
      return { size: info.size, mtimeMs: info.mtimeMs, isDirectory: info.isDirectory() }
    } catch {
      return null
    }
  }

  async readdir(dir: string): Promise<DirEntry[]> {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other',
    }))
  }

  async realpath(file: string): Promise<string | null> {
    try {
      return await resolveLinks(file)
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'ENOENT' || code === 'ENOTDIR') return null
      throw error
    }
  }

  /** Retries for some seconds: on Windows a folder can't go while a process that is just closing still uses it. */
  removeDir(dir: string): Promise<void> {
    return rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }

  homeDir(): Promise<string> {
    return Promise.resolve(homedir())
  }

  spawn(command: string, args: string[], options: MachineSpawnOptions): SpawnedProcess {
    // Not `spawn({ signal })`: on Windows that kills the CLI before the SDK's graceful shutdown has run.
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: 'pipe', windowsHide: true })
    const { signal } = options
    if (signal) {
      if (signal.aborted) child.kill()
      else signal.addEventListener('abort', () => child.kill(), { once: true })
    }
    return child
  }
}
