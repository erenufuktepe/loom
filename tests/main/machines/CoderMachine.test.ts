import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { CoderMachine } from '../../../src/main/machines/CoderMachine'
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
  return { stdout, stderr, stdin: new PassThrough(), exit: Promise.resolve({ code, signal: null }), close: vi.fn() }
}

function fakeSession(sftp: Partial<SftpLike> = {}, exec: SshSession['exec'] = vi.fn()) {
  const session: SshSession = {
    exec,
    sftp: () => Promise.resolve(sftp as SftpLike),
    close: vi.fn(),
    onClose: vi.fn(),
  }
  return session
}

describe('CoderMachine', () => {
  it('builds a cd and quoted command line', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('ok\n', '', 0))
    const machine = new CoderMachine(host, fakeSession({}, exec))
    expect(await machine.exec('git', ['status'], '/w s')).toBe('ok\n')
    expect(exec).toHaveBeenCalledWith("cd '/w s' && 'git' 'status'")
  })

  it('does not cd without a cwd', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', '', 0))
    await new CoderMachine(host, fakeSession({}, exec)).exec('ls', ["it's"])
    expect(exec).toHaveBeenCalledWith("'ls' 'it'\\''s'")
  })

  it('turns a non-zero exit into a CommandError with the stderr text', async () => {
    const exec = vi.fn().mockResolvedValue(fakeExec('', 'fatal: nope\n', 1))
    const error = await new CoderMachine(host, fakeSession({}, exec)).exec('git', ['x']).catch((e) => e)
    expect(error).toBeInstanceOf(CommandError)
    expect(error.exitCode).toBe(1)
    expect(error.message).toBe('fatal: nope')
  })

  it('stat maps seconds to mtimeMs and kind', async () => {
    const stat = vi.fn().mockResolvedValue({ size: 5, mtime: 1700000000, isDirectory: () => false })
    const machine = new CoderMachine(host, fakeSession({ stat }))
    expect(await machine.stat('/a')).toEqual({ size: 5, mtimeMs: 1700000000000, isDirectory: false })
  })

  it('stat returns null only for no such file', async () => {
    const machine = new CoderMachine(host, fakeSession({ stat: () => Promise.reject(sshError(2, 'No such file')) }))
    expect(await machine.stat('/a')).toBeNull()
  })

  it('stat rejects on other SFTP errors', async () => {
    const machine = new CoderMachine(host, fakeSession({ stat: () => Promise.reject(sshError(3, 'Permission denied')) }))
    await expect(machine.stat('/a')).rejects.toThrow('Permission denied')
  })

  it('readdir maps kinds', async () => {
    const attrs = (dir: boolean, file: boolean) => ({ isDirectory: () => dir, isFile: () => file })
    const readdir = vi.fn().mockResolvedValue([
      { filename: 'a.txt', attrs: attrs(false, true) },
      { filename: 'src', attrs: attrs(true, false) },
      { filename: 'link', attrs: attrs(false, false) },
    ])
    expect(await new CoderMachine(host, fakeSession({ readdir })).readdir('/w')).toEqual([
      { name: 'a.txt', kind: 'file' },
      { name: 'src', kind: 'dir' },
      { name: 'link', kind: 'other' },
    ])
  })

  it('caches the home directory', async () => {
    const realpath = vi.fn().mockResolvedValue('/home/coder')
    const machine = new CoderMachine(host, fakeSession({ realpath }))
    expect(await machine.homeDir()).toBe('/home/coder')
    expect(await machine.homeDir()).toBe('/home/coder')
    expect(realpath).toHaveBeenCalledTimes(1)
    expect(realpath).toHaveBeenCalledWith('.')
  })

  it('writeFile writes then stats the remote file, never using the local clock', async () => {
    const writeFile = vi.fn().mockResolvedValue(undefined)
    const stat = vi.fn().mockResolvedValue({ size: 2, mtime: 1700000001, isDirectory: () => false })
    const machine = new CoderMachine(host, fakeSession({ writeFile, stat }))
    await machine.writeFile('/a', 'hi')
    expect(writeFile).toHaveBeenCalledWith('/a', 'hi')
    expect(stat).toHaveBeenCalledWith('/a')
    expect((await machine.stat('/a'))?.mtimeMs).toBe(1700000001000)
  })

  it('exposes the host id and a posix path', () => {
    const machine = new CoderMachine(host, fakeSession())
    expect(machine.hostId).toBe('h1')
    expect(machine.path.join('/a', 'b')).toBe('/a/b')
  })
})
