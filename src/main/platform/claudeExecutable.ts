import { createRequire } from 'node:module'
import { sep } from 'node:path'

/**
 * In a packaged app the SDK's native CLI sits inside app.asar, where it cannot
 * be executed; electron-builder unpacks it beside the archive, so point there.
 * In dev the SDK finds its binary itself, unless LOOM_FAKE_CLAUDE names a script to run instead (the UI tests).
 */
export function claudeExecutable(isPackaged: boolean): string | undefined {
  if (!isPackaged) return process.env.LOOM_FAKE_CLAUDE || undefined
  const binary = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const require = createRequire(import.meta.url)
  const resolved = require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/${binary}`)
  return resolved.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`)
}
