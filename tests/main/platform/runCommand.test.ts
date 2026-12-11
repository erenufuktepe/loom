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
})
