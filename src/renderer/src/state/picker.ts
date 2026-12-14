import type { CoderWorkspace, Host, Project, ProjectRoot } from '@shared/models'

/** Which agent a workspace is reached through: ask when it has several, before any host is added for it. */
export function agentChoice(workspace: CoderWorkspace): { ask: true } | { ask: false; agent: string | null } {
  return workspace.agents.length > 1 ? { ask: true } : { ask: false, agent: null }
}

/** A host Loom already has for the workspace (any agent): starting is per workspace, so it will do for Start. */
export function hostOfWorkspace(hosts: Host[], workspace: string): Host | undefined {
  return hosts.find((host) => host.workspace === workspace)
}

/** The hosts the location picker added during this visit that still hold no project or linked folder. */
export function hostsToDropOnLeave(created: string[], projects: Project[], roots: ProjectRoot[]): string[] {
  const used = new Set([...projects, ...roots].map((item) => item.hostId))
  return created.filter((hostId) => !used.has(hostId))
}
