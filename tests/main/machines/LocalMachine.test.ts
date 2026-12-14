import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import { CommandError } from '../../../src/main/platform/runCommand'

describe('LocalMachine', () => {
  const machine = new LocalMachine()
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'loom-machine-'))
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('has no host id', () => {
    expect(machine.hostId).toBeNull()
  })

  it('stats a missing file as null', async () => {
    expect(await machine.stat(join(dir, 'nope'))).toBeNull()
  })

  it('stats files and folders', async () => {
    await writeFile(join(dir, 'a.txt'), 'abc')
    expect(await machine.stat(join(dir, 'a.txt'))).toMatchObject({ size: 3, isDirectory: false })
    expect((await machine.stat(dir))?.isDirectory).toBe(true)
  })

  it('lists entry kinds', async () => {
    await writeFile(join(dir, 'a.txt'), 'x')
    await mkdir(join(dir, 'sub'))
    const entries = await machine.readdir(dir)
    expect(entries.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'a.txt', kind: 'file' },
      { name: 'sub', kind: 'dir' },
    ])
  })

  it('writes then reads a file', async () => {
    const file = join(dir, 'b.txt')
    await machine.writeFile(file, 'héllo')
    expect((await machine.readFile(file)).toString('utf8')).toBe('héllo')
  })

  it('runs a command', async () => {
    expect(await machine.exec('git', ['--version'])).toContain('git version')
  })

  it('rejects a failing command with a CommandError and exit code', async () => {
    const error = await machine.exec('git', ['definitely-not-a-command'], dir).catch((e) => e)
    expect(error).toBeInstanceOf(CommandError)
    expect(typeof error.exitCode).toBe('number')
  })
})
