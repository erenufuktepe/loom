import type { CoderWorkspace, FolderListing, Host, Project, ProjectRoot } from '@shared/models'

/** The machine whose folders the location picker shows, with its first listing (or why it couldn't be read). */
export type Picking =
  | { host: Host; status: 'opening' }
  | { host: Host; status: 'ready'; listing: FolderListing | null; error: string | null }

/** `hosts` with `host` added or replaced, by name. */
export function withHost(hosts: Host[], host: Host): Host[] {
  return [...hosts.filter((known) => known.id !== host.id), host].sort((a, b) => a.label.localeCompare(b.label))
}

/** Which agent a Coder workspace is reached through: ask when it has several, before any host is added for it. */
export function agentChoice(workspace: CoderWorkspace): { ask: true } | { ask: false; agent: string | null } {
  return workspace.agents.length > 1 ? { ask: true } : { ask: false, agent: null }
}

/** A host Loom already has for the Coder workspace (any agent): starting is per workspace, so it will do for Start. */
export function hostOfWorkspace(hosts: Host[], workspace: string): Host | undefined {
  return hosts.find((host) => host.kind === 'coder' && host.address === workspace)
}

/** The hosts the location picker added during this visit that still hold no repo or workspace. */
export function hostsToDropOnLeave(created: string[], projects: Project[], roots: ProjectRoot[]): string[] {
  const used = new Set([...projects, ...roots].map((item) => item.hostId))
  return created.filter((hostId) => !used.has(hostId))
}
