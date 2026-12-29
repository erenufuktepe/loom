import type { AuthState, Host, HostConnection, HostState, Job, Project } from '@shared/models'

export type AuthView = AuthState | { status: 'checking' }

/** Dollar figures are hidden on a Claude subscription, where they are API-price estimates, not charges. */
export function costVisibleFor(auth: AuthView | undefined): boolean {
  return !(auth?.status === 'ok' && auth.subscription)
}

/** What jobs cost on machines whose login is billed by the token; null when there is nothing to show. */
export function billedCost(state: {
  jobs: Record<string, Pick<Job, 'projectId' | 'costUsd'>>
  projects: Project[]
  generalProjects: Project[]
  auths: Record<string, AuthView>
}): number | null {
  const hostOf = new Map([...state.projects, ...state.generalProjects].map((project) => [project.id, project.hostId]))
  const cost = Object.values(state.jobs)
    .filter((job) => {
      const auth = state.auths[hostOf.get(job.projectId) ?? 'local']
      return auth?.status === 'ok' && costVisibleFor(auth)
    })
    .reduce((sum, job) => sum + job.costUsd, 0)
  return cost > 0 ? cost : null
}

export function hostLabel(hosts: Host[], hostId: string | null): string {
  if (hostId === null) return 'This computer'
  return hosts.find((host) => host.id === hostId)?.label ?? hostId
}

/** Whether a view on this host shows the Start banner: the workspace is stopped, or starting after a click. */
export function needsStart(states: Record<string, HostState>, hostId: string | null): boolean {
  const connection = hostId === null ? undefined : states[hostId]?.connection
  return connection === 'stopped' || connection === 'starting'
}

const CONNECTION_TEXT: Record<HostConnection, string> = {
  idle: '',
  connecting: 'Connecting…',
  connected: 'Connected',
  stopped: 'Stopped',
  starting: 'Starting…',
  unreachable: 'Unreachable',
}

/** A workspace connection's state in words; empty while idle (no connection open, nothing wrong). */
export function connectionText(connection: HostConnection): string {
  return CONNECTION_TEXT[connection]
}

/** An error's message without Electron's "Error invoking remote method '…': Error: " wrapper. */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}
