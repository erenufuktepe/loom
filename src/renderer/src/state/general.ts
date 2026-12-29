import type { Host, HostState, ProjectRoot } from '@shared/models'

/**
 * Where a general chat runs unless you choose: a workspace on a connected Coder machine, else one on this computer,
 * else (null) Loom's own folder on this computer. Never on a server of yours by itself.
 */
export function defaultGeneralRoot(roots: ProjectRoot[], hosts: Host[], hostStates: Record<string, HostState>): string | null {
  const ready = new Set(hosts.filter((host) => host.kind === 'coder' && hostStates[host.id]?.connection === 'connected').map((host) => host.id))
  const remote = roots.find((root) => root.hostId !== null && ready.has(root.hostId))
  return (remote ?? roots.find((root) => root.hostId === null))?.id ?? null
}

/** A workspace as the general chat's place menu shows it. */
export function placeLabel(root: ProjectRoot, hostLabel: (hostId: string) => string | undefined): string {
  return root.hostId === null ? `${root.name} · this computer` : `${root.name} · ${hostLabel(root.hostId) ?? 'another machine'}`
}
