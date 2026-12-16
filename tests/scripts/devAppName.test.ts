import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renameCommands, renameDevBundle } from '../../scripts/devAppName.mjs'

const plist = join('/repo', 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist')

describe('renameDevBundle', () => {
  it('sets both bundle names to Loom with plutil', () => {
    expect(renameCommands('/x/Info.plist')).toEqual([
      ['-replace', 'CFBundleName', '-string', 'Loom', '/x/Info.plist'],
      ['-replace', 'CFBundleDisplayName', '-string', 'Loom', '/x/Info.plist'],
    ])
  })

  it('renames the bundle on macOS', () => {
    const calls: string[][] = []
    const done = renameDevBundle('/repo', { platform: 'darwin', exists: () => true, run: (args) => calls.push(args) })
    expect(done).toBe(true)
    expect(calls).toEqual(renameCommands(plist))
  })

  it('does nothing on other platforms or without Electron installed', () => {
    const calls: string[][] = []
    const run = (args: string[]) => calls.push(args)
    expect(renameDevBundle('/repo', { platform: 'win32', exists: () => true, run })).toBe(false)
    expect(renameDevBundle('/repo', { platform: 'darwin', exists: () => false, run })).toBe(false)
    expect(calls).toEqual([])
  })
})
