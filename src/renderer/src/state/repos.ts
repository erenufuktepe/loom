import type { Host, HostState, Job, Project, ProjectRoot } from '@shared/models'

/** One machine on the Repos screen: its linked folders and its repos. */
export interface MachineSection {
  hostId: string | null
  name: string
  roots: ProjectRoot[]
  projects: Project[]
}

/** This computer first, then each workspace in the order it was added; a workspace shows even with no repos yet. */
export function machineSections(projects: Project[], roots: ProjectRoot[], hosts: Host[]): MachineSection[] {
  const section = (hostId: string | null, name: string): MachineSection => ({
    hostId,
    name,
    roots: roots.filter((root) => root.hostId === hostId),
    projects: projects.filter((project) => project.hostId === hostId),
  })
  return [section(null, 'This computer'), ...hosts.map((host) => section(host.id, host.label))]
}

export interface JobCount {
  jobs: number
  /** Running, queued or waiting for an approval. */
  working: number
}

/** Each repo's jobs, counted in one go for the whole list. */
export function jobCounts(jobs: Job[]): Map<string, JobCount> {
  const counts = new Map<string, JobCount>()
  for (const job of jobs) {
    const count = counts.get(job.projectId) ?? { jobs: 0, working: 0 }
    count.jobs++
    if (job.status === 'running' || job.status === 'queued' || job.status === 'needs-approval') count.working++
    counts.set(job.projectId, count)
  }
  return counts
}

/** Whether Loom may read a machine's repos now: this computer, or a workspace it is already connected to. */
export function readable(hostId: string | null, states: Record<string, HostState>): boolean {
  return hostId === null || states[hostId]?.connection === 'connected'
}

/** The state a machine's header shows. */
export function machineState(section: MachineSection, states: Record<string, HostState>): string {
  const repos = `${section.projects.length} ${section.projects.length === 1 ? 'repo' : 'repos'}`
  if (section.hostId === null) return repos
  switch (states[section.hostId]?.connection) {
    case 'connected':
      return `connected · ${repos}`
    case 'connecting':
      return 'Connecting…'
    case 'starting':
      return 'Starting…'
    case 'stopped':
      return 'Stopped'
    case 'unreachable':
      return "Can't reach it"
    default:
      return `not connected · ${repos}`
  }
}
