import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { CommandError } from '../platform/runCommand'
import type { Machine, ProcessMachine } from './Machine'
import { shellQuote } from './shellQuote'

export const MINIMUM_CLAUDE_VERSION = '2.1.326'

/** The Claude Code a workspace runs: the path that answered `--version`, and that version. */
export interface RemoteClaude {
  path: string
  version: string
}

export type ClaudeSpawner = (options: SpawnOptions) => SpawnedProcess

const FORWARDED_ENV = /^(CLAUDE_CODE_|CLAUDE_AGENT_SDK_)/

/** The only variables sent to a remote `claude`: never API keys, config dirs, PATH or HOME from this computer. */
export function remoteEnv(env: Record<string, string | undefined>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined && FORWARDED_ENV.test(name)) kept[name] = value
  return kept
}

export function parseClaudeVersion(output: string): string | null {
  return /\d+\.\d+\.\d+/.exec(output)?.[0] ?? null
}

export function isSupportedVersion(version: string, minimum = MINIMUM_CLAUDE_VERSION): boolean {
  const have = version.split('.').map(Number)
  const need = minimum.split('.').map(Number)
  for (let i = 0; i < need.length; i++) {
    const a = have[i] ?? 0
    const b = need[i] ?? 0
    if (a !== b) return a > b
  }
  return true
}

/** True when the command ran and failed (not found, not executable), as opposed to the connection failing. */
function ranAndFailed(error: unknown): boolean {
  return error instanceof CommandError && error.exitCode !== null
}

async function versionAt(machine: Machine, path: string): Promise<string | null> {
  try {
    return parseClaudeVersion(await machine.exec(path, ['--version']))
  } catch (error) {
    if (ranAndFailed(error)) return null
    throw error
  }
}

/** The `claude` a login shell finds, if it is an absolute path (an alias isn't). */
async function onLoginPath(machine: Machine): Promise<string | null> {
  try {
    const found = (await machine.exec('bash', ['-lc', 'command -v claude'])).trim()
    return found.startsWith('/') ? found : null
  } catch (error) {
    if (ranAndFailed(error)) return null
    throw error
  }
}

/**
 * Finds the workspace's Claude Code: the login shell's `claude`, then the local installer's
 * `~/.claude/local/claude` (often only reachable through a `.bashrc` alias), then `~/.local/bin/claude`. The first
 * that answers `--version` is used; it must be 2.1.326 or newer. Loom never installs or updates it.
 */
export async function checkRemoteClaude(machine: Machine, label: string): Promise<RemoteClaude> {
  const home = await machine.homeDir()
  const fixed = [machine.path.join(home, '.claude', 'local', 'claude'), machine.path.join(home, '.local', 'bin', 'claude')]
  const fromShell = await onLoginPath(machine)
  const candidates = fromShell ? [fromShell, ...fixed.filter((path) => path !== fromShell)] : fixed
  for (const path of candidates) {
    const version = await versionAt(machine, path)
    if (!version) continue
    if (!isSupportedVersion(version)) {
      throw new Error(
        `Claude Code ${version} in ${label} is too old for Loom; update it there to ${MINIMUM_CLAUDE_VERSION} or newer.`,
      )
    }
    return { path, version }
  }
  const tried = [fromShell ?? "claude on the login shell's PATH", ...fixed.filter((path) => path !== fromShell)]
  throw new Error(`Claude Code isn't installed in ${label}. Tried: ${tried.join(', ')}.`)
}

/** `"$HOME/.loom/run/"'<jobId>.pid'`: the job's pid file, for a bash script on the workspace. */
function pidFile(jobId: string): string {
  return `"$HOME/.loom/run/"${shellQuote([`${jobId}.pid`])}`
}

/**
 * Bash run as `bash -lc <script> claude <args…>`: starts `claudePath` with the arguments as the leader of its own
 * process group (setsid), keeps that group's id in `~/.loom/run/<jobId>.pid` while it runs, and removes the file
 * when it ends. A process left behind by a dropped connection can then be killed by `killStale`.
 */
export function launcherScript(jobId: string, claudePath: string): string {
  return [
    'mkdir -p "$HOME/.loom/run"',
    `pid=${pidFile(jobId)}`,
    `trap 'rm -f "$pid"' EXIT`,
    // Inside setsid the shell leads the new group, so its $$ is the group id; exec keeps that pid for claude.
    // This shell has no job control, so its child is no group leader and setsid runs in the foreground.
    `run='echo $$ > "$0" && exec "$@"'`,
    `if command -v setsid >/dev/null 2>&1; then launch=setsid; else launch=; fi`,
    `$launch bash -c "$run" "$pid" ${shellQuote([claudePath])} "$@"`,
  ].join('\n')
}

/** Kills the process group a job's earlier launcher left running, if its pid file is there, and removes the file. */
export async function killStale(machine: Machine, jobId: string): Promise<void> {
  const script = [
    `f=${pidFile(jobId)}`,
    'if [ -f "$f" ]; then',
    '  p=$(cat "$f" 2>/dev/null)',
    `  case "$p" in ''|*[!0-9]*) ;; *) kill -TERM -- -"$p" 2>/dev/null ;; esac`,
    '  rm -f "$f"',
    'fi',
    'exit 0',
  ].join('\n')
  try {
    await machine.exec('bash', ['-c', script])
  } catch (error) {
    // A missing file or process is not a failure; a lost connection is.
    if (!ranAndFailed(error)) throw error
  }
}

/**
 * The SDK's `spawnClaudeCodeProcess` for a job on a workspace. `options.command` (this computer's CLI) is
 * ignored: the launcher runs the workspace's own `claudePath` in `options.cwd`, with only the allowed variables.
 * The SDK's signal only aborts after its stdin-EOF grace window; then the channel is closed and anything the job
 * left running is killed.
 */
export function remoteSpawner(machine: ProcessMachine, jobId: string, claudePath: string): ClaudeSpawner {
  return (options) => {
    const child = machine.spawn('bash', ['-lc', launcherScript(jobId, claudePath), 'claude', ...options.args], {
      cwd: options.cwd,
      env: remoteEnv(options.env),
    })
    let exited = false
    child.once('exit', () => {
      exited = true
    })
    const abort = () => {
      if (exited) return
      child.kill('SIGTERM')
      void killStale(machine, jobId).catch(() => undefined)
    }
    if (options.signal.aborted) abort()
    else options.signal.addEventListener('abort', abort, { once: true })
    return child
  }
}
