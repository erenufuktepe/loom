import { posix } from 'node:path'

/**
 * PATH with the folders command-line tools are usually installed in. A Mac app opened from Finder or the Dock gets
 * only the system's own folders, so gh and coder from Homebrew would look uninstalled.
 */
export function withToolFolders(path: string | undefined, home: string): string {
  const entries = (path ?? '').split(':').filter(Boolean)
  const usual = ['/opt/homebrew/bin', '/usr/local/bin', posix.join(home, '.local/bin')]
  return [...entries, ...usual.filter((folder) => !entries.includes(folder))].join(':')
}
