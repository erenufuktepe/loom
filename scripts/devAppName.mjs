// In development macOS shows the name of Electron's own bundle (menu bar, Dock, Cmd+Tab). This renames that bundle
// in node_modules to Loom after every install. Packaged builds are named by electron-builder and don't need it.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NAME = 'Loom'

export function renameCommands(plist, name = NAME) {
  return ['CFBundleName', 'CFBundleDisplayName'].map((key) => ['-replace', key, '-string', name, plist])
}

export function renameDevBundle(root, options = {}) {
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? existsSync
  const run = options.run ?? ((args) => execFileSync('plutil', args))
  if (platform !== 'darwin') return false
  const plist = join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist')
  if (!exists(plist)) return false
  for (const args of renameCommands(plist)) run(args)
  return true
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    if (renameDevBundle(process.cwd())) console.log(`Electron's development bundle is now named ${NAME}.`)
  } catch (error) {
    console.warn(`Couldn't rename Electron's development bundle: ${error.message}`)
  }
}
