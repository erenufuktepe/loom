import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { SshMachine } from '../../../src/main/machines/SshMachine'
import type { SftpLike, SshExec, SshSession } from '../../../src/main/machines/SshSession'
import { CommandError } from '../../../src/main/platform/runCommand'

const host = { id: 'h1', kind: 'coder' as const, workspace: 'alice/dev', agent: null, label: 'dev' }

function sshError(code: number, message: string) {
  return Object.assign(new Error(message), { code })
}

function fakeExec(out: string, err: string, code: number | null): SshExec {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  stdout.end(out)
  stderr.end(err)
  return {
    stdout,
    stderr,
    stdin: new PassThrough(),
    exit: Promise.resolve({ code, signal: null }),
    close: vi.fn(),
    signal: vi.fn(),
  }
}

/** A channel that stays open until the test ends it. */
function liveExec() {
  let finish: (exit: { code: number | null; signal: string | null }) => void = () => {}
  const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => (finish = resolve))
  const channel = {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    exit,
    close: vi.fn(() => finish({ code: null, signal: null })),
    signal: vi.fn(),
  } satisfies SshExec
  return { channel, finish }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

function fakeSession(sftp: Partial<SftpLike> = {}, exec: SshSession['exec'] = vi.fn()) {
  const session: SshSession = {
    exec,
    sftp: () => Promise.resolve(sftp as SftpLike),
    close: vi.fn(),
    onClose: vi.fn(),
  }
  return session
}

describe('SshMachine', () => {
  it('builds a cd and quoted command line', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('ok\n', '', 0))
    const machine = new SshMachine(host.id, fakeSession({}, exec))
    expect(await machine.exec('git', ['status'], '/w s')).toBe('ok\n')
    expect(exec).toHaveBeenCalledWith("cd '/w s' && 'git' 'status'")
  })

  it('does not cd without a cwd', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', '', 0))
    await new SshMachine(host.id, fakeSession({}, exec)).exec('ls', ["it's"])
    expect(exec).toHaveBeenCalledWith("'ls' 'it'\\''s'")
  })

  it('turns a non-zero exit into a CommandError with the stderr text', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', 'fatal: nope\n', 1))
    const error = await new SshMachine(host.id, fakeSession({}, exec)).exec('git', ['x']).catch((e) => e)
    expect(error).toBeInstanceOf(CommandError)
    expect(error.exitCode).toBe(1)
    expect(error.message).toBe('fatal: nope')
  })

  it('ends a command that prints more than the limit', async () => {
    const { channel } = liveExec()
    const machine = new SshMachine(host.id, fakeSession({}, vi.fn().mockResolvedValue(channel)), 10)
    const running = machine.exec('git', ['diff'])
    channel.stdout.write('12345')
    channel.stdout.write('678901')
    await expect(running).rejects.toMatchObject({ message: expect.stringContaining('printed more than'), exitCode: null })
    expect(channel.close).toHaveBeenCalled()
  })

  it('stat reads size, nanosecond modified time and kind from the stat command, quoted', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('5 1700000000.123456789 regular file\n', '', 0))
    const stat = vi.fn()
    const machine = new SshMachine(host.id, fakeSession({ stat }, exec))
    const info = await machine.stat("/w/it's a.ts")
    expect(exec).toHaveBeenCalledWith(`'stat' '-L' '-c' '%s %.9Y %F' '--' '/w/it'\\''s a.ts'`)
    expect(info?.size).toBe(5)
    expect(info?.isDirectory).toBe(false)
    expect(info?.mtimeMs).toBeCloseTo(1700000000123.457, 3)
    expect(stat).not.toHaveBeenCalled()
  })

  it('stat tells two modified times in the same second apart', async () => {
    const exec = vi
      .fn()
      .mockResolvedValueOnce(fakeExec('5 1700000000.100000000 regular file\n', '', 0))
      .mockResolvedValueOnce(fakeExec('5 1700000000.900000000 regular file\n', '', 0))
    const machine = new SshMachine(host.id, fakeSession({}, exec))
    const first = await machine.stat('/a')
    const second = await machine.stat('/a')
    expect(first!.mtimeMs).not.toBe(second!.mtimeMs)
  })

  it('stat reports a directory', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('4096 1700000000.000000000 directory\n', '', 0))
    expect((await new SshMachine(host.id, fakeSession({}, exec)).stat('/w'))?.isDirectory).toBe(true)
  })

  it('stat returns null when the stat command finds no such file', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', "stat: cannot statx '/a': No such file or directory\n", 1))
    const stat = vi.fn()
    expect(await new SshMachine(host.id, fakeSession({ stat }, exec)).stat('/a')).toBeNull()
    expect(stat).not.toHaveBeenCalled()
  })

  const statFails = () => vi.fn().mockResolvedValue(fakeExec('', 'stat: unrecognized option\n', 1))

  it('stat falls back to SFTP, in whole seconds, when the stat command fails otherwise', async () => {
    const stat = vi.fn().mockResolvedValue({ size: 5, mtime: 1700000000, isDirectory: () => false })
    const machine = new SshMachine(host.id, fakeSession({ stat }, statFails()))
    expect(await machine.stat('/a')).toEqual({ size: 5, mtimeMs: 1700000000000, isDirectory: false })
  })

  it('stat falls back to SFTP when the stat command prints something unexpected', async () => {
    const stat = vi.fn().mockResolvedValue({ size: 5, mtime: 1700000000, isDirectory: () => false })
    const exec = vi.fn().mockResolvedValue(fakeExec('5 ?Y regular file\n', '', 0))
    expect(await new SshMachine(host.id, fakeSession({ stat }, exec)).stat('/a')).toEqual({
      size: 5,
      mtimeMs: 1700000000000,
      isDirectory: false,
    })
  })

  it('stat returns null only for no such file over SFTP', async () => {
    const machine = new SshMachine(
      host.id,
      fakeSession({ stat: () => Promise.reject(sshError(2, 'No such file')) }, statFails()),
    )
    expect(await machine.stat('/a')).toBeNull()
  })

  it('stat rejects on other SFTP errors', async () => {
    const machine = new SshMachine(
      host.id,
      fakeSession({ stat: () => Promise.reject(sshError(3, 'Permission denied')) }, statFails()),
    )
    await expect(machine.stat('/a')).rejects.toThrow('Permission denied')
  })

  it('readdir maps kinds', async () => {
    const attrs = (dir: boolean, file: boolean) => ({ isDirectory: () => dir, isFile: () => file })
    const readdir = vi.fn().mockResolvedValue([
      { filename: 'a.txt', attrs: attrs(false, true) },
      { filename: 'src', attrs: attrs(true, false) },
      { filename: 'link', attrs: attrs(false, false) },
    ])
    expect(await new SshMachine(host.id, fakeSession({ readdir })).readdir('/w')).toEqual([
      { name: 'a.txt', kind: 'file' },
      { name: 'src', kind: 'dir' },
      { name: 'link', kind: 'other' },
    ])
  })

  it('resolves links with readlink, and gives null for a missing path', async () => {
    const exec = vi.fn().mockResolvedValueOnce(fakeExec('/real/a b\n', '', 0)).mockResolvedValueOnce(fakeExec('', '', 1))
    const machine = new SshMachine(host.id, fakeSession({}, exec))
    expect(await machine.realpath('/w/a b')).toBe('/real/a b')
    expect(exec).toHaveBeenCalledWith("'readlink' '-f' '--' '/w/a b'")
    expect(await machine.realpath('/w/none/x')).toBeNull()
  })

  it('deletes a folder with a quoted rm', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', '', 0))
    await new SshMachine(host.id, fakeSession({}, exec)).removeDir('/w/a b')
    expect(exec).toHaveBeenCalledWith("'rm' '-rf' '--' '/w/a b'")
  })

  it('caches the home directory', async () => {
    const realpath = vi.fn().mockResolvedValue('/home/coder')
    const machine = new SshMachine(host.id, fakeSession({ realpath }))
    expect(await machine.homeDir()).toBe('/home/coder')
    expect(await machine.homeDir()).toBe('/home/coder')
    expect(realpath).toHaveBeenCalledTimes(1)
    expect(realpath).toHaveBeenCalledWith('.')
  })

  it('writeFile writes then stats the remote file, never using the local clock', async () => {
    const writeFile = vi.fn().mockResolvedValue(undefined)
    const stat = vi.fn().mockResolvedValue({ size: 2, mtime: 1700000001, isDirectory: () => false })
    const machine = new SshMachine(host.id, fakeSession({ writeFile, stat }, statFails()))
    await machine.writeFile('/a', 'hi')
    expect(writeFile).toHaveBeenCalledWith('/a', 'hi')
    expect(stat).toHaveBeenCalledWith('/a')
    expect((await machine.stat('/a'))?.mtimeMs).toBe(1700000001000)
  })

  it('exposes the host id and a posix path', () => {
    const machine = new SshMachine(host.id, fakeSession())
    expect(machine.hostId).toBe('h1')
    expect(machine.path.join('/a', 'b')).toBe('/a/b')
  })

  describe('spawn', () => {
    it('runs the command in the cwd with the given environment, quoted', () => {
      const exec = vi.fn().mockResolvedValue(liveExec().channel)
      new SshMachine(host.id, fakeSession({}, exec)).spawn('bash', ['-lc', "echo it's"], {
        cwd: '/home/alice/my app',
        env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', CLAUDE_CODE_UNSET: undefined },
      })
      expect(exec).toHaveBeenCalledWith(
        "cd '/home/alice/my app' && env 'CLAUDE_CODE_ENTRYPOINT=sdk-ts' 'bash' '-lc' 'echo it'\\''s'",
      )
    })

    it('pipes stdin, stdout and stderr through the channel and reports the exit', async () => {
      const { channel, finish } = liveExec()
      const process = new SshMachine(host.id, fakeSession({}, vi.fn().mockResolvedValue(channel))).spawn('claude', [], {
        env: {},
      })
      const exits: unknown[][] = []
      process.on('exit', (...args) => exits.push(args))
      const written: string[] = []
      channel.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()))
      const read: string[] = []
      process.stdout.on('data', (chunk: Buffer) => read.push(chunk.toString()))
      process.stdin.write('{"type":"user"}\n')
      await flush()
      channel.stdout.write('{"type":"result"}\n')
      await flush()
      expect(written).toEqual(['{"type":"user"}\n'])
      expect(read).toEqual(['{"type":"result"}\n'])
      expect(process.exitCode).toBeNull()
      finish({ code: 0, signal: null })
      await flush()
      expect(exits).toEqual([[0, null]])
      expect(process.exitCode).toBe(0)
    })

    it('kill sends the signal on the channel, then closes it', async () => {
      const { channel } = liveExec()
      const process = new SshMachine(host.id, fakeSession({}, vi.fn().mockResolvedValue(channel))).spawn('claude', [], {
        env: {},
      })
      await flush()
      expect(process.kill('SIGTERM')).toBe(true)
      expect(process.killed).toBe(true)
      expect(channel.signal).toHaveBeenCalledWith('TERM')
      expect(channel.close).toHaveBeenCalled()
    })

    it('closes a channel that opens after the process was killed', async () => {
      const { channel } = liveExec()
      const process = new SshMachine(host.id, fakeSession({}, vi.fn().mockResolvedValue(channel))).spawn('claude', [], {
        env: {},
      })
      process.kill('SIGTERM')
      await flush()
      expect(channel.close).toHaveBeenCalled()
    })

    it('reports a channel that fails to open as an error', async () => {
      const process = new SshMachine(
        host.id,
        fakeSession({}, vi.fn().mockRejectedValue(new Error('Channel open failure'))),
      ).spawn('claude', [], { env: {} })
      const errors: Error[] = []
      process.on('error', (error) => errors.push(error))
      await flush()
      expect(errors.map((error) => error.message)).toEqual(['Channel open failure'])
    })
  })
})
