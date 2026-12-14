import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Finds the git repositories directly inside a folder, for linked project folders. */
export class RepoScanner {
  /** Child folders with a `.git` folder or file, sorted by name; null when `root` isn't a readable folder. */
  async listRepos(root: string): Promise<string[] | null> {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => null)
    if (!entries) return null
    const folders = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    const repos = await Promise.all(
      folders.map(async (name) => ((await isRepo(join(root, name))) ? join(root, name) : null)),
    )
    return repos.filter((path): path is string => path !== null)
  }
}

async function isRepo(folder: string): Promise<boolean> {
  return stat(join(folder, '.git')).then(
    () => true,
    () => false,
  )
}
