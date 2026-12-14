import type { AuthState, Host, HostState } from '@shared/models'

export type AuthView = AuthState | { status: 'checking' }

/** Dollar figures are hidden on a Claude subscription, where they are API-price estimates, not charges. */
export function costVisibleFor(auth: AuthView | undefined): boolean {
  return !(auth?.status === 'ok' && auth.subscription)
}

export function hostLabel(hosts: Host[], hostId: string | null): string {
  if (hostId === null) return 'This computer'
  return hosts.find((host) => host.id === hostId)?.label ?? hostId
}

export function isStopped(states: Record<string, HostState>, hostId: string | null): boolean {
  return hostId !== null && states[hostId]?.connection === 'stopped'
}
