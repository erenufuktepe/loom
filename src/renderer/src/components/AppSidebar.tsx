import { useEffect, useMemo, type CSSProperties } from 'react'
import type { Job } from '@shared/models'
import { sidebarGroups } from '../state/home'
import { projectDisplayName } from '../state/history'
import { connectionText, needsStart } from '../state/hosts'
import { agentsLabel } from '../state/agents'
import { jobLabel } from '../state/jobLabel'
import { projectColour } from '../state/projectColour'
import { useOverlay } from '../state/overlay'
import { IS_MAC, keysText } from '../state/shortcuts'
import { projectById, useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { KeyIcon, LinkFolderIcon, PlusIcon, SearchIcon } from './Icons'
import { HostDot, StatusDot } from './StatusDot'
import { showsKerberos, ticketLabel } from '../state/kerberos'
import { rowDelay, useTheme } from '../state/theme'
import { ThemeEmblem } from './theme/ThemeEmblem'
import { ThemePicker } from './theme/ThemePicker'
import { WorkingIcon } from './theme/WorkingIcon'
import { VineOrnament } from './theme/realm/VineOrnament'

/** The home layout's sidebar: New job, Home, every job by what it needs, your repos and machines. */
export function AppSidebar() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const homeOpen = useLoom((s) => s.homeOpen)
  const showHome = useLoom((s) => s.showHome)
  const showBoard = useLoom((s) => s.showBoard)
  const showWatch = useLoom((s) => s.showWatch)
  const showRepos = useLoom((s) => s.showRepos)
  const showHistory = useLoom((s) => s.showHistory)
  const reposOn = useLoom((s) => !s.homeOpen && s.activeTab === 'repos')
  const historyOn = useLoom((s) => !s.homeOpen && s.activeTab === 'history')
  const watchOn = useLoom((s) => !s.homeOpen && s.activeTab === 'watch')
  const boardOn = useLoom((s) => !s.homeOpen && s.activeTab === 'board')
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const generalProjects = useLoom((s) => s.generalProjects)
  const now = useNow(true, 60_000)
  const groups = useMemo(
    () => sidebarGroups(Object.values(jobs), new Set([...projects, ...generalProjects].map((project) => project.id)), now),
    [jobs, projects, generalProjects, now],
  )
  const waiting = groups.needsYou.filter((job) => job.status === 'needs-approval').length
  const working = groups.working.length
  const realm = useTheme((s) => s.theme === 'realm')

  return (
    <nav className="app-sidebar" aria-label="Loom">
      <div className="app-brand">
        <ThemeEmblem />
        Loom
      </div>
      <button className="app-search" onClick={() => useOverlay.getState().show('palette')} title="Find a job, repo, page or action">
        <SearchIcon size={14} />
        Search…
        <kbd>{keysText('Mod+P', IS_MAC)}</kbd>
      </button>
      <button className="app-new-job" onClick={newGeneralChat}>
        New job
      </button>
      <button className={`app-nav${homeOpen ? ' on' : ''}`} onClick={showHome} aria-current={homeOpen ? 'page' : undefined}>
        Home
        {waiting > 0 && <span className="app-badge">{waiting}</span>}
      </button>
      <button className={`app-nav${watchOn ? ' on' : ''}`} onClick={showWatch} aria-current={watchOn ? 'page' : undefined}>
        Watch
        {working > 0 && <span className="app-badge quiet">{working}</span>}
      </button>
      <button className={`app-nav${boardOn ? ' on' : ''}`} onClick={showBoard} aria-current={boardOn ? 'page' : undefined}>
        Board
      </button>
      <button className={`app-nav${reposOn ? ' on' : ''}`} onClick={showRepos} aria-current={reposOn ? 'page' : undefined}>
        Repos
      </button>
      <button
        className={`app-nav${historyOn ? ' on' : ''}`}
        onClick={() => showHistory()}
        aria-current={historyOn ? 'page' : undefined}
        title={`Every chat, with search (${keysText('Mod+K', IS_MAC)})`}
      >
        Chats
      </button>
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

function RepoList() {
  const projects = useLoom((s) => s.projects)
  const showHistory = useLoom((s) => s.showHistory)
  const newChat = useLoom((s) => s.newChat)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  return (
    <section className="app-group">
      <h2 className="app-group-title">
        Repos
        <span className="spacer" />
        <button className="icon-button" onClick={() => showLocationPicker('root')} title="Link a folder of repos">
          <LinkFolderIcon size={14} />
        </button>
        <button className="icon-button" onClick={() => showLocationPicker('project')} title="Add a project folder">
          <PlusIcon size={14} />
        </button>
      </h2>
      {projects.length === 0 && <p className="app-note">Add a project or link a folder of repos to start.</p>}
      {projects.map((project) => (
        <div key={project.id} className="app-repo-row" style={{ '--repo-colour': projectColour(project.id) } as CSSProperties}>
          <button
            className="app-repo"
            onClick={() => showHistory(project.id)}
            title={`All chats in ${project.name}`}
          >
            <span className="app-repo-swatch" aria-hidden />
            {project.name}
          </button>
          <button
            className="icon-button app-repo-new"
            onClick={() => newChat(project.id)}
            title={`New chat in ${project.name}`}
            aria-label={`New chat in ${project.name}`}
          >
            <PlusIcon size={12} />
          </button>
        </div>
      ))}
    </section>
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
  const auth = useLoom((s) => s.auth)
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
          <span key={host.id} className="app-machine" title={state?.message ?? host.workspace}>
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
      <span className="app-account muted">
        {auth.status === 'ok' ? auth.label : 'Not logged in'}
        <span className="spacer" />
        <ThemePicker />
      </span>
    </footer>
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
