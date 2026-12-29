import type { Host, HostState, Job, KerberosStatus, KubeFolder, Project, ProjectRoot } from '@shared/models'
import { showsKerberos, ticketLabel, type TicketLabel } from './kerberos'

/** One machine on the Repos screen: its workspaces and its repos. */
export interface MachineSection {
  hostId: string | null
  name: string
  roots: ProjectRoot[]
  projects: Project[]
}

/** This computer first, then the other machines; one shows even with no repos yet. */
export function machineSections(projects: Project[], roots: ProjectRoot[], hosts: Host[]): MachineSection[] {
  const section = (hostId: string | null, name: string): MachineSection => ({
    hostId,
    name,
    roots: roots.filter((root) => root.hostId === hostId),
    projects: projects.filter((project) => project.hostId === hostId),
  })
  return [section(null, 'This computer'), ...hosts.map((host) => section(host.id, host.label))]
}

/** A workspace with the repos found in it; `root` null: the repos added one by one. */
export interface RepoGroup {
  root: ProjectRoot | null
  projects: Project[]
}

/** A machine's repos by the folder they come from, in the folders' order; ones added by themselves come last. */
export function repoGroups({ roots, projects }: MachineSection): RepoGroup[] {
  const linked = roots.map((root) => ({ root, projects: projects.filter((project) => project.rootId === root.id) }))
  const alone = projects.filter((project) => !roots.some((root) => root.id === project.rootId))
  return alone.length > 0 ? [...linked, { root: null, projects: alone }] : linked
}

/** A foldable part of the sidebar's repos: one workspace, or a machine's repos added one by one. */
export interface SidebarRepos {
  key: string
  name: string
  /** Its machine; null while every repo is on the same one. */
  machine: string | null
  projects: Project[]
}

/** The sidebar's repos by machine, then workspace; ones without repos are left out. */
export function sidebarRepos(projects: Project[], roots: ProjectRoot[], hosts: Host[]): SidebarRepos[] {
  const sections = machineSections(projects, roots, hosts).filter((section) => section.projects.length > 0)
  return sections.flatMap((section) =>
    repoGroups(section)
      .filter((group) => group.projects.length > 0)
      .map((group) => ({
        key: group.root?.id ?? `alone:${section.hostId ?? 'local'}`,
        name: group.root?.name ?? 'Other repos',
        machine: sections.length > 1 ? section.name : null,
        projects: group.projects,
      })),
  )
}

/** What a folded machine tool says about itself; `attention` opens it. */
export interface ToolLabel extends TicketLabel {
  attention: boolean
}

/** Kerberos on a machine: it opens by itself only when a ticket Loom can renew is about to expire or has. */
export function kerberosTool(status: KerberosStatus, now: number): ToolLabel {
  if (!showsKerberos(status)) return { tone: 'muted', text: 'not set up', attention: false }
  if (!status.ticket) return { tone: 'muted', text: 'not connected', attention: false }
  const label = ticketLabel(status.ticket, now)
  return { ...label, attention: status.principal !== null && (label.tone === 'warn' || label.tone === 'bad') }
}

/** Kubeconfigs on a machine: what its folders hold, or that something in them can't be read. */
export function kubeTool(folders: KubeFolder[]): ToolLabel {
  const label = (text: string, tone: ToolLabel['tone'] = 'muted') => ({ tone, text, attention: false })
  if (folders.length === 0) return label('not set up')
  if (folders.some((folder) => folder.error)) return label("can't read a folder", 'warn')
  const files = folders.flatMap((folder) => folder.files ?? [])
  if (files.some((file) => file.error)) return label("can't read a file", 'warn')
  if (folders.every((folder) => folder.files === null)) return label('not connected')
  const contexts = files.reduce((sum, file) => sum + file.contexts.length, 0)
  return label(contexts === 1 ? '1 context' : `${contexts} contexts`)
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

/** Whether Loom may read a machine's repos now: this computer, or a machine it is already connected to. */
export function readable(hostId: string | null, states: Record<string, HostState>): boolean {
  return hostId === null || states[hostId]?.connection === 'connected'
}

/** The state a machine's header shows. */
export function machineState(section: MachineSection, states: Record<string, HostState>): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
  const repos = [
    ...(section.roots.length > 1 ? [count(section.roots.length, 'workspace')] : []),
    count(section.projects.length, 'repo'),
  ].join(' · ')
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
