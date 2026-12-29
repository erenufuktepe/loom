import type { Machine } from '../machines/Machine'
import { CommandError } from '../platform/runCommand'

/**
 * Runs the git CLI. Output is UTF-8 text; git's own message becomes the error. Without optional locks a status
 * never holds index.lock, which would fail a commit Claude or you make at that moment.
 */
export class Git {
  constructor(
    private readonly machine: Machine,
    private readonly binary = 'git',
  ) {}

  run(cwd: string, args: string[]): Promise<string> {
    return this.machine.exec(this.binary, ['--no-optional-locks', '-c', 'core.quotepath=off', ...args], cwd)
  }

  /** Like run, but a non-zero exit gives null instead of an error. */
  async tryRun(cwd: string, args: string[]): Promise<string | null> {
    try {
      return await this.run(cwd, args)
    } catch (error) {
      if (error instanceof CommandError && error.exitCode !== null) return null
      throw error
    }
  }
}
