import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CommandError, runCommand } from '../../../src/main/platform/runCommand'

describe('runCommand', () => {
  it('resolves with stdout', async () => {
    await expect(runCommand(process.execPath, ['-e', 'process.stdout.write("hi")'])).resolves.toBe('hi')
  })

  it('rejects with stderr and the exit code', async () => {
    const error = await runCommand(process.execPath, ['-e', 'console.error("boom"); process.exit(3)']).catch((e) => e)
    expect(error).toBeInstanceOf(CommandError)
    expect(error).toMatchObject({ message: 'boom', exitCode: 3, missing: false })
  })

  it('marks a binary that is not on PATH as missing', async () => {
    const error = await runCommand('loom-no-such-binary', []).catch((e) => e)
    expect(error).toMatchObject({ exitCode: null, missing: true })
  })

  it('blames a missing working folder, not the binary', async () => {
    const error = await runCommand(process.execPath, ['-e', ''], join(tmpdir(), 'loom-no-such-folder')).catch((e) => e)
    expect(error).toMatchObject({ exitCode: null, missing: false })
    expect(error.message).toContain('is gone')
  })

  it('gives the command no input to wait for', async () => {
    const script = 'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write("ended"))'
    await expect(runCommand(process.execPath, ['-e', script])).resolves.toBe('ended')
  })

  it('ends a command that hangs once its timeout passes', async () => {
    const error = await runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], undefined, 300).catch((e) => e)
    expect(error).toMatchObject({ exitCode: null, missing: false })
    expect(error.message).toContain('timeout')
  })
})
