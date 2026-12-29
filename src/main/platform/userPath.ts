import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { posix } from 'node:path'

const MARK = '__loom_path__'
/** Prints PATH between marks, since a shell's startup files may print too. printenv, as fish keeps PATH as a list. */
const SCRIPT = `echo ${MARK}; /usr/bin/printenv PATH; echo ${MARK}`
const BETWEEN_MARKS = new RegExp(`${MARK}\\s*\\n(.*)\\n\\s*${MARK}`)

/**
 * PATH with the folders command-line tools are usually installed in. A Mac app opened from Finder or the Dock gets
 * only the system's own folders, so gh and coder from Homebrew would look uninstalled.
 */
export function withToolFolders(path: string | undefined, home: string): string {
  return joined(path, ['/opt/homebrew/bin', '/usr/local/bin', posix.join(home, '.local/bin')].join(':'))
}

/** The login shell's PATH, then what this app had besides. */
export function withLoginPath(path: string | undefined, loginPath: string | null): string {
  return joined(loginPath ?? undefined, path)
}

/**
 * PATH as a terminal has it (nvm's node, say), read from a login shell; null when it can't be read in time. The shell
 * is interactive too, because nvm and others are set up in .zshrc, which only an interactive one reads.
 */
export function loginShellPath(
  shell: string,
  timeoutMs = 5000,
  start: (command: string, args: string[], options: SpawnOptions) => ChildProcess = spawn,
): Promise<string | null> {
  return new Promise((resolve) => {
    const child = start(shell, ['-ilc', SCRIPT], {
      stdio: ['ignore', 'pipe', 'ignore'],
      // Its own group, so a hung one ends with everything it started.
      detached: true,
      windowsHide: true,
      // Oh My Zsh would ask about updates, or open tmux.
      env: { ...process.env, DISABLE_AUTO_UPDATE: 'true', ZSH_TMUX_AUTOSTART: 'false' },
    })
    let output = ''
    const finish = (path: string | null) => {
      clearTimeout(timer)
      // Something started in the background may keep the pipe open.
      child.stdout?.destroy()
      child.unref()
      resolve(path)
    }
    const timer = setTimeout(() => {
      endGroup(child)
      finish(null)
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      const path = BETWEEN_MARKS.exec(output)?.[1]?.trim()
      if (path) finish(path)
    })
    child.on('error', () => finish(null))
    child.on('close', () => finish(null))
  })
}

/** An interactive shell ignores SIGTERM. */
function endGroup(child: ChildProcess): void {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL')
    else child.kill('SIGKILL')
  } catch {
    // Gone already.
  }
}

/** The folders of both, in order, each once. */
function joined(...paths: (string | undefined)[]): string {
  return [...new Set(paths.flatMap((path) => (path ?? '').split(':')).filter(Boolean))].join(':')
}
