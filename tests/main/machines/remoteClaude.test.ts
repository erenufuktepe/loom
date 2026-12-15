import { execFile, execFileSync, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path, { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Machine, MachineSpawnOptions, ProcessMachine } from '../../../src/main/machines/Machine'
import {
  checkRemoteClaude,
  isSupportedVersion,
  killStale,
  launcherScript,
  parseClaudeVersion,
  remoteEnv,
  remoteSpawner,
  START_TIME_OF,
} from '../../../src/main/machines/remoteClaude'
import { CommandError } from '../../../src/main/platform/runCommand'

type Exec = (command: string, args: string[], cwd?: string) => Promise<string>

/** A fake process the spawner hands back to the SDK. */
function fakeProcess() {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    killed: false,
    exitCode: null,
    kill: vi.fn(() => true),
  }) as unknown as SpawnedProcess & EventEmitter & { kill: ReturnType<typeof vi.fn> }
}

/** A workspace with `/home/alice` as its home, whose commands are answered by `exec`. */
function fakeMachine(exec: Exec) {
  const spawned: { command: string; args: string[]; options: MachineSpawnOptions; process: ReturnType<typeof fakeProcess> }[] = []
  const machine: ProcessMachine = {
    hostId: 'h1',
    path: path.posix,
    exec: vi.fn(exec),
    readFile: () => Promise.reject(new Error('unused')),
    writeFile: () => Promise.reject(new Error('unused')),
    stat: () => Promise.reject(new Error('unused')),
    readdir: () => Promise.reject(new Error('unused')),
    homeDir: () => Promise.resolve('/home/alice'),
    spawn: (command, args, options) => {
      const process = fakeProcess()
      spawned.push({ command, args, options, process })
      return process
    },
  }
  return { machine, spawned, exec: machine.exec as ReturnType<typeof vi.fn<Exec>> }
}

const notFound = () => Promise.reject(new CommandError('bash: claude: command not found', 127))

/** The path whose version a call asks for, through a login shell like the launcher's; null for other calls. */
const versionOf = (command: string, args: string[]) =>
  command === 'bash' && args[0] === '-lc' && args[1] === '"$0" --version' ? args[2]! : null

describe('remoteEnv', () => {
  it('keeps only the variables the SDK sets for Claude Code', () => {
    const sdkSet = {
      CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
      CLAUDE_AGENT_SDK_VERSION: '0.3.337',
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
      CLAUDE_CODE_SDK_READS_SESSION_STATE: '1',
      CLAUDE_CODE_SDK_READS_STARTUP_MARKS: '1',
      CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH: '1',
      CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH: '1',
      CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'markdown',
    }
    expect(
      remoteEnv({
        ...sdkSet,
        CLAUDE_CODE_UNSET: undefined,
        CLAUDE_CODE_OAUTH_TOKEN: 'local-login',
        CLAUDE_CODE_USE_BEDROCK: '1',
        CLAUDE_CODE_USE_VERTEX: '1',
        CLAUDE_AGENT_SDK_ANYTHING: 'x',
        ANTHROPIC_API_KEY: 'secret',
        ANTHROPIC_BASE_URL: 'https://example.invalid',
        CLAUDE_CONFIG_DIR: '/Users/me/.claude',
        PATH: '/usr/bin',
        HOME: '/Users/me',
      }),
    ).toEqual(sdkSet)
  })

  it('drops an SDK variable without a value', () => {
    expect(remoteEnv({ CLAUDE_CODE_ENTRYPOINT: undefined })).toEqual({})
  })
})

describe('versions', () => {
  it('reads the first x.y.z from the version output', () => {
    expect(parseClaudeVersion('2.1.340 (Claude Code)')).toBe('2.1.340')
    expect(parseClaudeVersion('nothing here')).toBeNull()
  })

  it('accepts 2.1.326 and newer', () => {
    expect(isSupportedVersion('2.1.325')).toBe(false)
    expect(isSupportedVersion('2.1.326')).toBe(true)
    expect(isSupportedVersion('2.2.0')).toBe(true)
    expect(isSupportedVersion('10.0.0')).toBe(true)
    expect(isSupportedVersion('1.9.999')).toBe(false)
  })
})

describe('checkRemoteClaude', () => {
  it('uses the claude a login shell finds', async () => {
    const { machine, exec } = fakeMachine((command, args) => {
      if (versionOf(command, args) === '/usr/local/bin/claude') return Promise.resolve('2.1.340 (Claude Code)\n')
      if (command === 'bash' && args[1] === 'command -v claude') return Promise.resolve('/usr/local/bin/claude\n')
      return notFound()
    })
    await expect(checkRemoteClaude(machine, 'alice/dev')).resolves.toEqual({
      path: '/usr/local/bin/claude',
      version: '2.1.340',
    })
    expect(exec).toHaveBeenCalledWith('bash', ['-lc', 'command -v claude'])
  })

  it('asks each candidate its version through a login shell, as the launcher runs it', async () => {
    const { machine, exec } = fakeMachine((command, args) =>
      versionOf(command, args) === '/home/alice/.claude/local/claude' ? Promise.resolve('2.1.400') : notFound(),
    )
    await checkRemoteClaude(machine, 'alice/dev')
    expect(exec).toHaveBeenCalledWith('bash', ['-lc', '"$0" --version', '/home/alice/.claude/local/claude'])
    expect(exec.mock.calls.every(([command]) => command === 'bash')).toBe(true)
  })

  it("falls back to the local installer's path under the workspace home", async () => {
    const { machine } = fakeMachine((command, args) =>
      versionOf(command, args) === '/home/alice/.claude/local/claude' ? Promise.resolve('2.1.400 (Claude Code)') : notFound(),
    )
    await expect(checkRemoteClaude(machine, 'alice/dev')).resolves.toEqual({
      path: '/home/alice/.claude/local/claude',
      version: '2.1.400',
    })
  })

  it('then to ~/.local/bin/claude', async () => {
    const { machine } = fakeMachine((command, args) =>
      versionOf(command, args) === '/home/alice/.local/bin/claude' ? Promise.resolve('2.1.326') : notFound(),
    )
    await expect(checkRemoteClaude(machine, 'alice/dev')).resolves.toEqual({
      path: '/home/alice/.local/bin/claude',
      version: '2.1.326',
    })
  })

  it('says Claude Code is not installed, naming the paths it tried', async () => {
    const { machine } = fakeMachine(notFound)
    const error = await checkRemoteClaude(machine, 'alice/dev').catch((e: Error) => e)
    expect((error as Error).message).toBe(
      "Claude Code isn't installed in alice/dev. Tried: claude on the login shell's PATH, " +
        '/home/alice/.claude/local/claude, /home/alice/.local/bin/claude.',
    )
  })

  it('refuses a version older than 2.1.326', async () => {
    const { machine } = fakeMachine((command, args) =>
      versionOf(command, args) ? Promise.resolve('2.1.300 (Claude Code)') : Promise.resolve('/usr/bin/claude\n'),
    )
    await expect(checkRemoteClaude(machine, 'alice/dev')).rejects.toThrow(
      'Claude Code 2.1.300 in alice/dev is too old for Loom; update it there to 2.1.326 or newer.',
    )
  })

  it('passes on a lost connection rather than calling Claude Code missing', async () => {
    const { machine } = fakeMachine(() => Promise.reject(new CommandError('bash failed', null)))
    await expect(checkRemoteClaude(machine, 'alice/dev')).rejects.toThrow('bash failed')
  })
})

describe('launcherScript', () => {
  it('runs the resolved claude in its own process group, in the background with stdin kept, and waits for it', () => {
    const script = launcherScript('job-1', '/home/alice/.claude/local/claude')
    expect(script).toContain('mkdir -p "$HOME/.loom/run"')
    expect(script).toContain(`"$HOME/.loom/run/"'job-1.pid'`)
    expect(script).toContain(`$launch '/home/alice/.claude/local/claude' "$@" <&0 &`)
    expect(script).toContain('g=$!')
    expect(script).toContain('wait "$g"')
  })

  it('removes the pid file on exit only if it is still its own and claude is gone', () => {
    const script = launcherScript('job-1', '/usr/bin/claude')
    expect(script).toContain(
      `trap 'if [ "$(cat "$pid" 2>/dev/null)" = "$me" ] && ! kill -0 "$g" 2>/dev/null; then rm -f "$pid"; fi' EXIT`,
    )
  })

  it('quotes a job id and path that would break the script', () => {
    const script = launcherScript("it's $HOME", '/opt/my claude/claude')
    expect(script).toContain(`'it'\\''s $HOME.pid'`)
    expect(script).toContain(`'/opt/my claude/claude'`)
  })
})

describe('killStale', () => {
  it('kills the group only when its leader is still the process the launcher started, and removes the file', async () => {
    const { machine, exec } = fakeMachine(() => Promise.resolve(''))
    await killStale(machine, 'job-1')
    expect(exec).toHaveBeenCalledTimes(1)
    const [command, args] = exec.mock.calls[0]!
    expect(command).toBe('bash')
    expect(args[0]).toBe('-c')
    expect(args[1]).toContain(`"$HOME/.loom/run/"'job-1.pid'`)
    expect(args[1]).toContain('read -r p s < "$f"')
    expect(args[1]).toContain(`if [ -n "$s" ] && [ "$(${START_TIME_OF('$p')})" = "$s" ]; then\n      kill -TERM -- -"$p"`)
    expect(args[1]).toContain('rm -f "$f"')
  })

  it('waits up to 3 s for the group to end after TERM, in the same script, then KILLs it and removes the file', async () => {
    const { machine, exec } = fakeMachine(() => Promise.resolve(''))
    await killStale(machine, 'job-1')
    expect(exec).toHaveBeenCalledTimes(1)
    const script = exec.mock.calls[0]![1][1]!
    const owned = script.indexOf(`[ "$(${START_TIME_OF('$p')})" = "$s" ]`)
    const term = script.indexOf('kill -TERM -- -"$p"')
    const poll = script.indexOf('while [ "$i" -lt 30 ] && kill -0 -- -"$p" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done')
    const escalate = script.indexOf('if kill -0 -- -"$p" 2>/dev/null; then kill -KILL -- -"$p" 2>/dev/null; fi')
    const remove = script.indexOf('rm -f "$f"')
    expect([owned, term, poll, escalate, remove].every((at) => at >= 0)).toBe(true)
    expect(owned < term && term < poll && poll < escalate && escalate < remove).toBe(true)
  })

  it('never throws for a missing file or process', async () => {
    const { machine } = fakeMachine(() => Promise.reject(new CommandError('kill: no such process', 1)))
    await expect(killStale(machine, 'job-1')).resolves.toBeUndefined()
  })
})

/** Bash on this computer, where there is one (Git Bash on Windows), for running the real scripts. */
function findBash(): string | null {
  if (process.platform !== 'win32') return existsSync('/bin/bash') ? '/bin/bash' : null
  const git = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'bin', 'bash.exe')
  return existsSync(git) ? git : null
}

const bash = findBash()
const posixGroups = bash !== null && process.platform === 'linux' && existsSync('/usr/bin/setsid')

describe.runIf(bash)('the scripts, run by bash', () => {
  let home: string
  let claude: string

  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'loom-launch-'))).replace(/\\/g, '/')
    claude = `${home}/fake claude`
    // Prints its arguments, waits for one line on stdin, echoes it and exits 3.
    writeFileSync(claude, '#!/bin/bash\necho "args:$*"\nread line\necho "got:$line"\nexit 3\n', { mode: 0o755 })
  })

  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))

  const env = () => ({ ...process.env, HOME: home })
  const pidPath = () => join(home, '.loom', 'run', 'job-1.pid')
  const run = (script: string) => execFileSync(bash!, ['-c', script], { env: env(), encoding: 'utf8' }).trim()
  const alive = (pid: string) => run(`kill -0 ${pid} 2>/dev/null && echo yes || echo no`) === 'yes'

  /** Machine whose commands are run by local bash with `home` as HOME. */
  const bashMachine = (): Machine => ({
    ...fakeMachine(() => Promise.resolve('')).machine,
    exec: (command, args) =>
      new Promise((resolve, reject) =>
        execFile(command === 'bash' ? bash! : command, args, { env: env() }, (error, stdout) =>
          error ? reject(new CommandError(error.message, typeof error.code === 'number' ? error.code : null)) : resolve(stdout),
        ),
      ),
  })

  const launch = (args: string[]) =>
    spawn(bash!, ['-c', launcherScript('job-1', claude), 'claude', ...args], { env: env(), stdio: 'pipe' })

  const outputOf = (child: ReturnType<typeof launch>) =>
    new Promise<{ out: string; code: number | null }>((resolve) => {
      let out = ''
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.on('close', (code) => resolve({ out, code }))
    })

  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    expect(check()).toBe(true)
  }

  it('passes arguments and stdin through, returns the exit code and removes its pid file', async () => {
    const child = launch(['--x', 'a b'])
    const done = outputOf(child)
    await waitFor(() => existsSync(pidPath()))
    child.stdin.end('hello\n')
    const { out, code } = await done
    expect(out).toBe('args:--x a b\ngot:hello\n')
    expect(code).toBe(3)
    expect(existsSync(pidPath())).toBe(false)
  })

  it("leaves a newer launcher's pid file alone when it exits", async () => {
    const child = launch([])
    const done = outputOf(child)
    await waitFor(() => existsSync(pidPath()))
    writeFileSync(pidPath(), '999999 1\n')
    child.stdin.end('bye\n')
    await done
    expect(readFileSync(pidPath(), 'utf8')).toBe('999999 1\n')
  })

  it('removes a pid file whose process is now something else, without signalling it', async () => {
    const other = run('sleep 30 >/dev/null 2>&1 & echo $!')
    try {
      mkdirSync(join(home, '.loom', 'run'), { recursive: true })
      writeFileSync(pidPath(), `${other} 1\n`)
      await killStale(bashMachine(), 'job-1')
      expect(existsSync(pidPath())).toBe(false)
      expect(alive(other)).toBe(true)
    } finally {
      run(`kill ${other} 2>/dev/null; true`)
    }
  })

  it.runIf(posixGroups)(
    'KILLs a group that ignores TERM before resolving, then removes the pid file',
    async () => {
      writeFileSync(claude, "#!/bin/bash\ntrap '' TERM\nwhile :; do sleep 0.1; done\n", { mode: 0o755 })
      const child = launch([])
      await waitFor(() => existsSync(pidPath()))
      const [group] = readFileSync(pidPath(), 'utf8').trim().split(' ')
      await killStale(bashMachine(), 'job-1')
      await waitFor(() => !alive(group!))
      expect(existsSync(pidPath())).toBe(false)
      child.kill()
    },
    15_000,
  )

  it.runIf(posixGroups)('keeps the pid file when the launcher is hung up on, so killStale can end claude', async () => {
    // A busy claude that outlives its stdin: Node closes the launcher's stdin when it dies, which would end the
    // usual fake. Wait for the launcher's 'exit', since 'close' waits for claude too (it holds stdout).
    writeFileSync(claude, '#!/bin/bash\nsleep 30\n', { mode: 0o755 })
    const child = launch([])
    await waitFor(() => existsSync(pidPath()))
    const [group] = readFileSync(pidPath(), 'utf8').trim().split(' ')
    child.kill('SIGHUP')
    await new Promise((resolve) => child.on('exit', resolve))
    expect(existsSync(pidPath())).toBe(true)
    expect(alive(group!)).toBe(true)
    await killStale(bashMachine(), 'job-1')
    await waitFor(() => !alive(group!))
    expect(existsSync(pidPath())).toBe(false)
  })
})

describe('remoteSpawner', () => {
  const spawnOptions = (signal = new AbortController().signal) => ({
    command: '/Applications/Loom.app/claude',
    args: ['--foo', '--output-format', 'stream-json'],
    cwd: '/home/alice/app',
    env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', ANTHROPIC_API_KEY: 'secret', PATH: '/usr/bin', HOME: '/Users/me' },
    signal,
  })

  it('starts the launcher in a login shell with the SDK arguments, the remote cwd and the filtered env', () => {
    const { machine, spawned } = fakeMachine(() => Promise.resolve(''))
    const process = remoteSpawner(machine, 'job-1', '/usr/bin/claude')(spawnOptions())
    expect(spawned).toHaveLength(1)
    const [call] = spawned
    expect(process).toBe(call!.process)
    expect(call!.command).toBe('bash')
    expect(call!.args).toEqual([
      '-lc',
      launcherScript('job-1', '/usr/bin/claude'),
      'claude',
      '--foo',
      '--output-format',
      'stream-json',
    ])
    expect(call!.args.join(' ')).not.toContain('/Applications/Loom.app/claude')
    expect(call!.options.cwd).toBe('/home/alice/app')
    expect(call!.options.env).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' })
    expect(call!.options.signal).toBeUndefined()
  })

  it('on abort closes the channel and kills what is left of the job', async () => {
    const { machine, spawned, exec } = fakeMachine(() => Promise.resolve(''))
    const abort = new AbortController()
    remoteSpawner(machine, 'job-1', '/usr/bin/claude')(spawnOptions(abort.signal))
    expect(spawned[0]!.process.kill).not.toHaveBeenCalled()
    abort.abort()
    expect(spawned[0]!.process.kill).toHaveBeenCalled()
    await Promise.resolve()
    expect(exec.mock.calls.some(([command, args]) => command === 'bash' && args[1]?.includes("'job-1.pid'"))).toBe(true)
  })

  it('leaves a process that already exited alone on abort', () => {
    const { machine, spawned, exec } = fakeMachine(() => Promise.resolve(''))
    const abort = new AbortController()
    remoteSpawner(machine, 'job-1', '/usr/bin/claude')(spawnOptions(abort.signal))
    spawned[0]!.process.emit('exit', 0, null)
    abort.abort()
    expect(spawned[0]!.process.kill).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
  })
})
