import { spawn, type ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { loginShellPath, withLoginPath, withToolFolders } from '../../../src/main/platform/userPath'

it('adds the usual tool folders to PATH once, after what is there', () => {
  expect(withToolFolders('/usr/bin:/usr/local/bin', '/Users/a')).toBe(
    '/usr/bin:/usr/local/bin:/opt/homebrew/bin:/Users/a/.local/bin',
  )
  expect(withToolFolders(undefined, '/Users/a')).toBe('/opt/homebrew/bin:/usr/local/bin:/Users/a/.local/bin')
})

it("puts the login shell's folders first, and changes nothing without them", () => {
  expect(withLoginPath('/usr/bin:/opt/homebrew/bin', '/Users/a/.nvm/bin:/usr/bin')).toBe(
    '/Users/a/.nvm/bin:/usr/bin:/opt/homebrew/bin',
  )
  expect(withLoginPath('/usr/bin', null)).toBe('/usr/bin')
})

describe('loginShellPath', () => {
  /** Node plays the shell: `code` gets the script the shell would run. */
  const reading = (code: string, timeoutMs?: number) => {
    let child: ChildProcess | undefined
    const path = loginShellPath('zsh', timeoutMs, (_shell, args, options) => {
      expect(args[0]).toBe('-ilc')
      return (child = spawn(process.execPath, ['-e', code, '--', args[1]!], options))
    })
    return { path, child: child! }
  }
  const mark = `const mark = /echo (\\S+);/.exec(process.argv.at(-1))[1];`

  it('reads PATH between what the startup files print, though one left a program running', async () => {
    const { path, child } = reading(`${mark} console.log('Welcome\\n' + mark + '\\n/nvm/bin:/usr/bin\\n' + mark); setInterval(() => {}, 1000)`)
    await expect(path).resolves.toBe('/nvm/bin:/usr/bin')
    child.kill('SIGKILL')
  })

  it('gives up on a shell that hangs, and ends it', async () => {
    const { path, child } = reading('setInterval(() => {}, 1000)', 200)
    const ended = new Promise((resolve) => child.once('exit', resolve))
    await expect(path).resolves.toBeNull()
    await ended
  })

  it('gives null for a shell that fails or is not there', async () => {
    await expect(reading('process.exit(1)').path).resolves.toBeNull()
    await expect(loginShellPath('/no/such/shell')).resolves.toBeNull()
  })
})
