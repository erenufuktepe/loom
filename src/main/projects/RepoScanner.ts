import type { Machine } from '../machines/Machine'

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
    const repos = await Promise.all(
      folders.map(async (name) => ((await this.isRepo(this.machine.path.join(root, name))) ? this.machine.path.join(root, name) : null)),
    )
    return repos.filter((path): path is string => path !== null)
  }

  private async isRepo(folder: string): Promise<boolean> {
    return (await this.machine.stat(this.machine.path.join(folder, '.git'))) !== null
  }
}
