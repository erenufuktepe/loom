import { isUnreadable, type Machine } from '../machines/Machine'
import { mapLimit } from '../platform/mapLimit'

/** Folders checked at once: on a workspace each check is a command of its own. */
const MAX_CHECKS = 16

/** Finds the git repositories directly inside a folder, for linked project folders. */
export class RepoScanner {
  constructor(private readonly machine: Machine) {}

  /** Child folders with a `.git` folder or file, sorted by name; null when `root` isn't a readable folder. */
  async listRepos(root: string): Promise<string[] | null> {
    const entries = await this.machine.readdir(root).catch(() => null)
    if (!entries) return null
    const folders = entries
      .filter((entry) => entry.kind === 'dir' && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    const paths = folders.map((name) => this.machine.path.join(root, name))
    const isRepo = await mapLimit(paths, MAX_CHECKS, (path) => this.isRepo(path))
    return paths.filter((_, index) => isRepo[index])
  }

  private async isRepo(folder: string): Promise<boolean> {
    try {
      return (await this.machine.stat(this.machine.path.join(folder, '.git'))) !== null
    } catch (error) {
      // One private folder (`lost+found`) must not fail the scan; a lost connection must, or its repos would seem gone.
      if (isUnreadable(error)) return false
      throw error
    }
  }
}
