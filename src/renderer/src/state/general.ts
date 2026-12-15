import type { HostState, ProjectRoot } from '@shared/models'

/**
 * Where a general chat runs unless you choose: a linked folder on a connected Coder workspace, else a linked folder on
 * this computer, else (null) Loom's own folder on this computer.
 */
export function defaultGeneralRoot(roots: ProjectRoot[], hostStates: Record<string, HostState>): string | null {
  const remote = roots.find((root) => root.hostId !== null && hostStates[root.hostId]?.connection === 'connected')
  return (remote ?? roots.find((root) => root.hostId === null))?.id ?? null
}

/** A linked folder as the general chat's place menu shows it. */
export function placeLabel(root: ProjectRoot, hostLabel: (hostId: string) => string | undefined): string {
  return root.hostId === null ? `${root.name} · this computer` : `${root.name} · ${hostLabel(root.hostId) ?? 'workspace'}`
}
