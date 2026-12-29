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

/**
 * The variables the SDK itself sets for the Claude Code it starts (see where `query` builds the child's env in
 * `@anthropic-ai/claude-agent-sdk/sdk.mjs`). Nothing else from this computer goes to another machine: not API keys or
 * login tokens (`CLAUDE_CODE_OAUTH_TOKEN`), not provider switches (`CLAUDE_CODE_USE_BEDROCK`), not PATH or HOME.
 */
const SDK_SET_ENV = new Set([
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_CODE_SDK_READS_SESSION_STATE',
  'CLAUDE_CODE_SDK_READS_STARTUP_MARKS',
  'CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH',
  'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH',
  'CLAUDE_CODE_QUESTION_PREVIEW_FORMAT',
])

/** The only variables sent to a remote `claude`: the SDK's own, with values. */
export function remoteEnv(env: Record<string, string | undefined>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined && SDK_SET_ENV.has(name)) kept[name] = value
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

/** Asked through a login shell, as the launcher runs it: a wrapper script may need `node` from the login PATH. */
async function versionAt(machine: Machine, path: string): Promise<string | null> {
  try {
    return parseClaudeVersion(await machine.exec('bash', ['-lc', '"$0" --version', path]))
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
        `Claude Code ${version} on ${label} is too old for Loom; update it there to ${MINIMUM_CLAUDE_VERSION} or newer.`,
      )
    }
    return { path, version }
  }
  const tried = [fromShell ?? "claude on the login shell's PATH", ...fixed.filter((path) => path !== fromShell)]
  throw new Error(`Claude Code isn't installed on ${label}. Tried: ${tried.join(', ')}.`)
}

/** `"$HOME/.loom/run/"'<jobId>.pid'`: the job's pid file, for a bash script on the workspace. */
function pidFile(jobId: string): string {
  return `"$HOME/.loom/run/"${shellQuote([`${jobId}.pid`])}`
}

/**
 * Bash that prints when process `pid` started (field 22 of /proc/<pid>/stat, read after the command name, which
 * may hold spaces). A pid that was reused by another process has another start time. Empty without /proc.
 */
export const START_TIME_OF = (pid: string) => `sed 's/.*) //' "/proc/${pid}/stat" 2>/dev/null | cut -d' ' -f20`

/**
 * Bash run as `bash -lc <script> claude <args…>`. Starts `claudePath` with the arguments in the background (stdin
 * passed on explicitly, since a background command would get /dev/null) as the leader of its own process group
 * (setsid: a child of this shell, which has no job control, is no group leader, so setsid doesn't fork and `$!`
 * is the group id), and waits for it. While it runs, `~/.loom/run/<jobId>.pid` holds "<group id> <start time>",
 * so `killStale` can end what a dropped connection left behind.
 *
 * On exit the file is removed only if it is still this launcher's and claude is gone: a launcher hung up on by a
 * drop keeps it (claude may outlive it), and an old launcher never removes a newer one's.
 */
export function launcherScript(jobId: string, claudePath: string): string {
  return [
    'mkdir -p "$HOME/.loom/run"',
    `pid=${pidFile(jobId)}`,
    'if command -v setsid >/dev/null 2>&1; then launch=setsid; else launch=; fi',
    `$launch ${shellQuote([claudePath])} "$@" <&0 &`,
    'g=$!',
    `me="$g $(${START_TIME_OF('$g')})"`,
    'echo "$me" > "$pid"',
    `trap 'if [ "$(cat "$pid" 2>/dev/null)" = "$me" ] && ! kill -0 "$g" 2>/dev/null; then rm -f "$pid"; fi' EXIT`,
    'wait "$g"',
  ].join('\n')
}

/**
 * Ends what a job's earlier launcher left running, then removes its pid file. The group is signalled only when
 * its leader is still the process that launcher started (same start time), never a process that reused the pid.
 * After TERM it waits up to 3 s (polled inside the one script) and then KILLs the group, so it resolves only once
 * the old process can no longer edit files.
 */
export async function killStale(machine: Machine, jobId: string): Promise<void> {
  const script = [
    `f=${pidFile(jobId)}`,
    'if [ -f "$f" ]; then',
    '  read -r p s < "$f"',
    `  case "$p" in ''|*[!0-9]*) ;; *)`,
    `    if [ -n "$s" ] && [ "$(${START_TIME_OF('$p')})" = "$s" ]; then`,
    '      kill -TERM -- -"$p" 2>/dev/null',
    '      i=0',
    '      while [ "$i" -lt 30 ] && kill -0 -- -"$p" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done',
    '      if kill -0 -- -"$p" 2>/dev/null; then kill -KILL -- -"$p" 2>/dev/null; fi',
    '    fi ;;',
    '  esac',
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
 * The SDK's `spawnClaudeCodeProcess` for a job on another machine. `options.command` (this computer's CLI) is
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
