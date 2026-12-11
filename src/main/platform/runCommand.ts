import { execFile } from 'node:child_process'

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

/** Runs a CLI and resolves with its UTF-8 stdout; on failure its stderr becomes the error message. */
export function runCommand(binary: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        if (error.code === 'ENOENT') return reject(new CommandError(`${binary} is not installed or not on PATH`, null, true))
        const code = typeof error.code === 'number' ? error.code : null
        reject(new CommandError(stderr.trim() || error.message, code))
      },
    )
  })
}
