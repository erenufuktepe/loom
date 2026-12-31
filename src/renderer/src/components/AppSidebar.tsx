import { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import type { Job, Project } from '@shared/models'
import { sidebarGroups } from '../state/home'
import { projectDisplayName } from '../state/history'
import { billedCost, connectionText, needsStart } from '../state/hosts'
import { agentsLabel } from '../state/agents'
import { jobLabel } from '../state/jobLabel'
import { projectColour } from '../state/projectColour'
import { sidebarRepos } from '../state/repos'
import { readStored, writeStored } from '../state/storage'
import { useOverlay } from '../state/overlay'
import { IS_MAC, keysText } from '../state/shortcuts'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import {
  BoardIcon,
  ChatsIcon,
  ChevronIcon,
  FilesIcon,
  HomeIcon,
  KeyIcon,
  LinkFolderIcon,
  PlusIcon,
  ReposIcon,
  SearchIcon,
  SideBarIcon,
  WatchIcon,
} from './Icons'
import { HostDot, StatusDot } from './StatusDot'
import { showsKerberos, ticketLabel } from '../state/kerberos'
import { rowDelay, useTheme } from '../state/theme'
import { ThemeEmblem } from './theme/ThemeEmblem'
import { ThemePicker } from './theme/ThemePicker'
import { WorkingIcon } from './theme/WorkingIcon'
import { VineOrnament } from './theme/realm/VineOrnament'

interface Page {
  id: 'home' | 'watch' | 'board' | 'repos' | 'history'
  label: string
  icon: (props: { size?: number }) => ReactElement
  open: () => void
  title?: string
  badge?: { count: number; quiet: boolean; label: string }
}

/** The pages both the sidebar and its narrow rail lead to, and the one showing. */
function usePages(groups: ReturnType<typeof sidebarGroups>): { pages: Page[]; current: string | null } {
  const waiting = groups.needsYou.filter((job) => job.status === 'needs-approval').length
  const working = groups.working.length
  const current = useLoom((s) => (s.homeOpen ? 'home' : s.activeTab))
  const { showHome, showWatch, showBoard, showRepos, showHistory } = useLoom.getState()
  const pages: Page[] = [
    {
      id: 'home',
      label: 'Home',
      icon: HomeIcon,
      open: showHome,
      badge: { count: waiting, quiet: false, label: `${waiting} waiting for you` },
    },
    {
      id: 'watch',
      label: 'Watch',
      icon: WatchIcon,
      open: showWatch,
      badge: { count: working, quiet: true, label: `${working} working` },
    },
    { id: 'board', label: 'Board', icon: BoardIcon, open: showBoard },
    { id: 'repos', label: 'Repos', icon: ReposIcon, open: showRepos },
    {
      id: 'history',
      label: 'Chats',
      icon: ChatsIcon,
      open: () => showHistory(),
      title: `Every chat, with search (${keysText('Mod+K', IS_MAC)})`,
    },
  ]
  return { pages, current }
}

/** Every job Loom lists, by what it needs. */
function useJobGroups(): ReturnType<typeof sidebarGroups> {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const now = useNow(true, 60_000)
  return useMemo(
    () => sidebarGroups(Object.values(jobs), new Set([...projects, ...generalProjects].map((project) => project.id)), now),
    [jobs, projects, generalProjects, now],
  )
}

/** The sidebar: a new chat or job, the pages, every job by what it needs, your repos and machines. */
export function AppSidebar() {
  const groups = useJobGroups()
  const { pages, current } = usePages(groups)
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const showNewJob = useLoom((s) => s.showNewJob)
  const noRepos = useLoom((s) => s.projects.length === 0)
  const toggleSideBar = useLoom((s) => s.toggleSideBar)
  const realm = useTheme((s) => s.theme === 'realm')

  return (
    <nav className="app-sidebar" aria-label="Loom">
      <div className="app-brand">
        <ThemeEmblem />
        Loom
        <span className="spacer" />
        <button
          className="icon-button"
          onClick={toggleSideBar}
          title={`Hide the sidebar (${keysText('Mod+B', IS_MAC)})`}
          aria-label="Hide the sidebar"
        >
          <SideBarIcon size={16} />
        </button>
      </div>
      <button className="app-search" onClick={() => useOverlay.getState().show('palette')} title="Find a job, repo, page or action">
        <SearchIcon size={14} />
        Search…
        <kbd>{keysText('Mod+P', IS_MAC)}</kbd>
      </button>
      <div className="app-new">
        <button className="app-new-job" onClick={newGeneralChat} title={`Ask anything, across your repos (${keysText('Mod+N', IS_MAC)})`}>
          New chat
        </button>
        <button
          onClick={() => showNewJob(null)}
          disabled={noRepos}
          title={noRepos ? 'Add a repo first' : 'Start work in one repo, on its own branch if you like'}
        >
          New job
        </button>
      </div>
      {pages.map(({ id, label, icon: PageIcon, open, title, badge }) => (
        <button
          key={id}
          className={`app-nav${current === id ? ' on' : ''}`}
          onClick={open}
          aria-current={current === id ? 'page' : undefined}
          title={title}
        >
          <PageIcon size={16} />
          {label}
          {badge && badge.count > 0 && (
            <span className={`app-badge${badge.quiet ? ' quiet' : ''}`} title={badge.label}>
              {badge.count}
            </span>
          )}
        </button>
      ))}
      <div className="app-sidebar-scroll">
        <JobGroup title="Needs you" jobs={groups.needsYou} />
        <JobGroup title="Working" jobs={groups.working} working />
        <JobGroup title="Recent" jobs={groups.recent} />
        <RepoList />
      </div>
      {realm && <VineOrnament />}
      <Machines />
    </nav>
  )
}

/** The hidden sidebar's place: its pages as icons, so they and what needs you stay in reach. */
export function AppRail() {
  const { pages, current } = usePages(useJobGroups())
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const toggleSideBar = useLoom((s) => s.toggleSideBar)
  return (
    <nav className="app-rail" aria-label="Loom">
      <button
        className="app-rail-button"
        onClick={toggleSideBar}
        title={`Show the sidebar (${keysText('Mod+B', IS_MAC)})`}
        aria-label="Show the sidebar"
      >
        <SideBarIcon size={18} />
      </button>
      <button
        className="app-rail-button"
        onClick={() => useOverlay.getState().show('palette')}
        title={`Search (${keysText('Mod+P', IS_MAC)})`}
        aria-label="Search"
      >
        <SearchIcon size={18} />
      </button>
      <button className="app-rail-button" onClick={newGeneralChat} title={`New chat (${keysText('Mod+N', IS_MAC)})`} aria-label="New chat">
        <PlusIcon size={18} />
      </button>
      <span className="app-rail-line" />
      {pages.map(({ id, label, icon: PageIcon, open, badge }) => {
        const counted = badge && badge.count > 0 ? badge : null
        return (
          <button
            key={id}
            className={`app-rail-button${current === id ? ' on' : ''}`}
            onClick={open}
            aria-current={current === id ? 'page' : undefined}
            aria-label={counted ? `${label}, ${counted.label}` : label}
            title={counted ? `${label} · ${counted.label}` : label}
          >
            <PageIcon size={18} />
            {counted && <span className={`app-badge${counted.quiet ? ' quiet' : ''}`}>{counted.count}</span>}
          </button>
        )
      })}
    </nav>
  )
}

/** `working`: the Working group, whose running jobs show the theme's working icon. */
function JobGroup({ title, jobs, working = false }: { title: string; jobs: Job[]; working?: boolean }) {
  if (jobs.length === 0) return null
  return (
    <section className="app-group">
      <h2 className="app-group-title">{title}</h2>
      {jobs.map((job, index) => (
        <JobRow key={job.id} job={job} delay={working && job.status === 'running' ? rowDelay(index) : undefined} />
      ))}
    </section>
  )
}

/** `delay` set: a running job in the Working group, marked with the theme's working icon. */
function JobRow({ job, delay }: { job: Job; delay?: string }) {
  const activity = useLoom((s) => s.activities[job.id])
  const agents = useLoom((s) => s.agents[job.id]?.length ?? 0)
  const on = useLoom((s) => !s.homeOpen && s.activeJobId === job.id)
  const repo = useLoom((s) => projectDisplayName(projectById(s, job.projectId)))
  const openJob = useLoom((s) => s.openJob)
  const label = jobLabel(job, activity)
  return (
    <button
      className={`app-job${on ? ' on' : ''}${job.unread ? ' unread' : ''}`}
      style={{ '--repo-colour': projectColour(job.projectId) } as CSSProperties}
      onClick={() => void openJob(job.id)}
      title={job.title}
    >
      {delay ? <WorkingIcon title={label.line} delay={delay} /> : <StatusDot status={job.status} title={label.line} />}
      <span className="app-job-text">
        <span className="app-job-title">{job.title}</span>
        <span className="app-job-sub">
          {repo && <span className="app-job-repo">{repo}</span>}
          {repo && label.short && ' · '}
          {label.short}
        </span>
      </span>
      {agents > 0 && (
        <span className="app-job-agents" title={agentsLabel(agents)}>
          {agents}
        </span>
      )}
      {job.unread && <span className="app-job-unread" role="img" title="Not opened yet" aria-label="Not opened yet" />}
    </button>
  )
}

const FOLDED_KEY = 'loom.sidebarFolded'

/** Repos under their workspace, each foldable; a single workspace needs no heading. */
function RepoList() {
  const homeOpen = useLoom((s) => s.homeOpen)
  const projects = useLoom((s) => s.projects)
  const roots = useLoom((s) => s.roots)
  const hosts = useLoom((s) => s.hosts)
  const [folded, setFolded] = useState(() => new Set(readStored(FOLDED_KEY)?.split(' ')))
  const groups = useMemo(() => sidebarRepos(projects, roots, hosts), [projects, roots, hosts])
  const toggle = (key: string) => {
    const next = new Set(folded)
    if (!next.delete(key)) next.add(key)
    setFolded(next)
    writeStored(FOLDED_KEY, [...next].join(' '))
  }
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  return (
    <section className="app-group">
      <h2 className="app-group-title">
        Repos
        <span className="spacer" />
        <button className="icon-button" onClick={() => showLocationPicker('root')} title="Add a workspace">
          <LinkFolderIcon size={14} />
        </button>
        <button className="icon-button" onClick={() => showLocationPicker('project')} title="Add a repo">
          <PlusIcon size={14} />
        </button>
      </h2>
      {projects.length === 0 && !homeOpen && <p className="app-note">Add a workspace or a repo to start.</p>}
      {groups.length === 1
        ? groups[0]!.projects.map((project) => <RepoItem key={project.id} project={project} />)
        : groups.map(({ key, name, machine, projects: repos }) => {
            const open = !folded.has(key)
            return (
              <div key={key}>
                <button className="app-workspace" aria-expanded={open} onClick={() => toggle(key)}>
                  <ChevronIcon open={open} size={14} />
                  <span className="app-workspace-name">{name}</span>
                  {machine && <span className="app-workspace-machine">{machine}</span>}
                  {!open && <span className="app-workspace-count">{repos.length}</span>}
                </button>
                {open && repos.map((project) => <RepoItem key={project.id} project={project} />)}
              </div>
            )
          })}
    </section>
  )
}

function RepoItem({ project }: { project: Project }) {
  const showHistory = useLoom((s) => s.showHistory)
  const newChat = useLoom((s) => s.newChat)
  const showFiles = useLoom((s) => s.showFiles)
  return (
    <div className="app-repo-row" style={{ '--repo-colour': projectColour(project.id) } as CSSProperties}>
      <button className="app-repo" onClick={() => showHistory(project.id)} title={`All chats in ${project.name}`}>
        <span className="app-repo-swatch" aria-hidden />
        {project.name}
      </button>
      <span className="app-repo-actions">
        <button
          className="icon-button"
          onClick={() => showFiles(project.id)}
          title={`Browse files in ${project.name}`}
          aria-label={`Browse files in ${project.name}`}
        >
          <FilesIcon size={12} />
        </button>
        <button
          className="icon-button"
          onClick={() => newChat(project.id)}
          title={`New chat in ${project.name}`}
          aria-label={`New chat in ${project.name}`}
        >
          <PlusIcon size={12} />
        </button>
      </span>
    </div>
  )
}

/** Re-reads tickets every few minutes, so a kinit run in a terminal or an expiry shows without a click. */
const KERBEROS_REFRESH_MS = 5 * 60_000

function Machines() {
  const hosts = useLoom((s) => s.hosts)
  const loadAllKerberos = useLoom((s) => s.loadAllKerberos)
  useEffect(() => {
    const timer = setInterval(loadAllKerberos, KERBEROS_REFRESH_MS)
    return () => clearInterval(timer)
  }, [loadAllKerberos])
  const hostStates = useLoom((s) => s.hostStates)
  const startHost = useLoom((s) => s.startHost)
  return (
    <footer className="app-machines">
      <span className="app-machine">
        <HostDot connection="connected" />
        This computer
        <span className="spacer" />
        <KerberosKey hostId={null} />
      </span>
      {hosts.map((host) => {
        const state = hostStates[host.id]
        const connection = state?.connection ?? 'idle'
        return (
          <span key={host.id} className="app-machine" title={state?.message ?? host.address}>
            <HostDot connection={connection} />
            {host.label}
            <span className="spacer" />
            <KerberosKey hostId={host.id} />
            {connection === 'stopped' ? (
              <button className="small" onClick={() => void startHost(host.id)}>
                Start
              </button>
            ) : (
              <span className="muted">{needsStart(hostStates, host.id) ? 'Starting…' : connectionText(connection)}</span>
            )}
          </span>
        )
      })}
      <Account />
    </footer>
  )
}

/** The Claude login, what jobs cost where usage is billed by the token, and the theme. */
function Account() {
  const auth = useLoom((s) => s.auth)
  const cost = useLoom(billedCost)
  return (
    <span className="app-account muted">
      <span className="app-account-name">{auth.status === 'ok' ? auth.label : 'Not logged in'}</span>
      {cost !== null && <span title="Cost reported by Claude Code across all jobs"> · ${cost.toFixed(2)}</span>}
      {auth.status === 'ok' && auth.apiKeyOverride && (
        <span className="warn" title="ANTHROPIC_API_KEY is set, so usage goes to that API key">
          {' '}
          · API key
        </span>
      )}
      <span className="spacer" />
      <ThemePicker />
    </span>
  )
}

/** A machine's Kerberos ticket as a key: green valid, amber about to expire, red expired; a click opens Repos. */
function KerberosKey({ hostId }: { hostId: string | null }) {
  const status = useLoom((s) => s.kerberos[hostId ?? 'local'])
  const showRepos = useLoom((s) => s.showRepos)
  const now = useNow(true, 30_000)
  if (!showsKerberos(status) || !status?.ticket) return null
  const label = ticketLabel(status.ticket, now)
  const who = status.principal ?? status.ticket.principal
  return (
    <button
      className={`app-kerberos tone-${label.tone}`}
      onClick={showRepos}
      title={`Kerberos${who ? ` · ${who}` : ''}: ${label.text}. Open Repos to renew.`}
      aria-label={`Kerberos ticket: ${label.text}`}
    >
      <KeyIcon size={13} />
    </button>
  )
}
