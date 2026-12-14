import { EventEmitter } from 'node:events'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import type { MachineSpawnOptions, ProcessMachine } from '../../../src/main/machines/Machine'
import {
  checkRemoteClaude,
  isSupportedVersion,
  killStale,
  launcherScript,
  parseClaudeVersion,
  remoteEnv,
  remoteSpawner,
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

describe('remoteEnv', () => {
  it('keeps only CLAUDE_CODE_* and CLAUDE_AGENT_SDK_* variables with values', () => {
    expect(
      remoteEnv({
        CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
        CLAUDE_AGENT_SDK_VERSION: '1.0.0',
        CLAUDE_CODE_UNSET: undefined,
        ANTHROPIC_API_KEY: 'secret',
        ANTHROPIC_BASE_URL: 'https://example.invalid',
        CLAUDE_CONFIG_DIR: '/Users/me/.claude',
        PATH: '/usr/bin',
        HOME: '/Users/me',
      }),
    ).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', CLAUDE_AGENT_SDK_VERSION: '1.0.0' })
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
      if (command === 'bash') return Promise.resolve('/usr/local/bin/claude\n')
      if (command === '/usr/local/bin/claude' && args[0] === '--version') return Promise.resolve('2.1.340 (Claude Code)\n')
      return notFound()
    })
    await expect(checkRemoteClaude(machine, 'alice/dev')).resolves.toEqual({
      path: '/usr/local/bin/claude',
      version: '2.1.340',
    })
    expect(exec).toHaveBeenCalledWith('bash', ['-lc', 'command -v claude'])
  })

  it("falls back to the local installer's path under the workspace home", async () => {
    const { machine } = fakeMachine((command) =>
      command === '/home/alice/.claude/local/claude' ? Promise.resolve('2.1.400 (Claude Code)') : notFound(),
    )
    await expect(checkRemoteClaude(machine, 'alice/dev')).resolves.toEqual({
      path: '/home/alice/.claude/local/claude',
      version: '2.1.400',
    })
  })

  it('then to ~/.local/bin/claude', async () => {
    const { machine } = fakeMachine((command) =>
      command === '/home/alice/.local/bin/claude' ? Promise.resolve('2.1.326') : notFound(),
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
    const { machine } = fakeMachine((command) =>
      command === 'bash' ? Promise.resolve('/usr/bin/claude\n') : Promise.resolve('2.1.300 (Claude Code)'),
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
  it('runs the resolved claude in its own process group and keeps its pid while it runs', () => {
    const script = launcherScript('job-1', '/home/alice/.claude/local/claude')
    expect(script).toContain('mkdir -p "$HOME/.loom/run"')
    expect(script).toContain(`"$HOME/.loom/run/"'job-1.pid'`)
    expect(script).toContain('setsid')
    expect(script).toContain('echo $$')
    expect(script).toContain(`'/home/alice/.claude/local/claude' "$@"`)
    expect(script).toContain(`exec "$@"`)
    expect(script).toMatch(/trap 'rm -f "\$pid"' EXIT/)
  })

  it('quotes a job id and path that would break the script', () => {
    const script = launcherScript("it's $HOME", '/opt/my claude/claude')
    expect(script).toContain(`'it'\\''s $HOME.pid'`)
    expect(script).toContain(`'/opt/my claude/claude'`)
  })
})

describe('killStale', () => {
  it("signals the pid file's process group and removes the file, in one command", async () => {
    const { machine, exec } = fakeMachine(() => Promise.resolve(''))
    await killStale(machine, 'job-1')
    expect(exec).toHaveBeenCalledTimes(1)
    const [command, args] = exec.mock.calls[0]!
    expect(command).toBe('bash')
    expect(args[0]).toBe('-c')
    expect(args[1]).toContain(`"$HOME/.loom/run/"'job-1.pid'`)
    expect(args[1]).toContain('kill -TERM -- -"$p"')
    expect(args[1]).toContain('rm -f "$f"')
  })

  it('never throws for a missing file or process', async () => {
    const { machine } = fakeMachine(() => Promise.reject(new CommandError('kill: no such process', 1)))
    await expect(killStale(machine, 'job-1')).resolves.toBeUndefined()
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
