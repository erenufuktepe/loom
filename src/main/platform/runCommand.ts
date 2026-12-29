import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

export class CommandError extends Error {
  constructor(
    message: string,
    /** Null when the process never ran or was killed. */
    readonly exitCode: number | null,
    /** The binary wasn't found on PATH. */
    readonly missing = false,
  ) {
    super(message)
  }
}

/** A command that prints more than this fails, rather than fill the memory. */
export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/**
 * Runs a CLI and resolves with its UTF-8 stdout; on failure its stderr becomes the error message. It gets no input,
 * so one that asks a question ends instead of waiting for ever; `timeoutMs` ends one that hangs.
 */
export function runCommand(binary: string, args: string[], cwd?: string, timeoutMs = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      binary,
      args,
      { cwd, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: 'utf8', timeout: timeoutMs },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        // A missing working folder gives the same ENOENT as a missing binary.
        if (cwd && error.code === 'ENOENT' && !existsSync(cwd)) return reject(new CommandError(`The folder ${cwd} is gone`, null))
        if (error.code === 'ENOENT') return reject(new CommandError(`${binary} is not installed or not on PATH`, null, true))
        if (timeoutMs > 0 && error.killed && error.code === null) {
          return reject(new CommandError(`${binary} ${args[0] ?? ''}: timeout after ${timeoutMs / 1000} s`, null))
        }
        const code = typeof error.code === 'number' ? error.code : null
        reject(new CommandError(stderr.trim() || error.message, code))
      },
    )
    child.stdin?.end()
  })
}
