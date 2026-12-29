import { useMemo, useState, type CSSProperties } from 'react'
import type { Project } from '@shared/models'
import { jobCounts, machineSections, machineState, readable, type JobCount, type MachineSection } from '../state/repos'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { ConfirmButton } from './ConfirmButton'
import { OutsideSessions } from './DraftChat'
import { KerberosRow } from './KerberosRow'
import { KubeSection } from './KubeSection'
import { HostDot } from './StatusDot'

/** Your repos by machine, with their branch, uncommitted files and jobs; beside them, a repo's outside chats. */
export function ReposView() {
  const projects = useLoom((s) => s.projects)
  const roots = useLoom((s) => s.roots)
  const hosts = useLoom((s) => s.hosts)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const refreshRepos = useLoom((s) => s.refreshRepos)
  const loadOutsideSessions = useLoom((s) => s.loadOutsideSessions)
  const [selected, setSelected] = useState<string | null>(null)
  const jobs = useLoom((s) => s.jobs)
  const counts = useMemo(() => jobCounts(Object.values(jobs)), [jobs])
  const sections = machineSections(projects, roots, hosts)
  const chosen = projects.find((project) => project.id === selected) ?? null

  const select = (project: Project) => {
    setSelected(project.id)
    void loadOutsideSessions(project.id)
  }

  return (
    <section className="repos">
      <header className="repos-head">
        <h2>Repos</h2>
        <span className="muted">Found in your linked folders. New repos show up on their own.</span>
        <span className="spacer" />
        <button
          className="ghost"
          onClick={refreshRepos}
          title="Read branches and changes again"
          aria-label="Read branches and changes again"
        >
          ↻
        </button>
        <button onClick={() => showLocationPicker('root')}>Link a folder of repos</button>
        <button onClick={() => showLocationPicker('project')}>Add a repo</button>
      </header>
      <div className="repos-body">
        <div className="repos-machines">
          {sections.map((section) => (
            <Machine key={section.hostId ?? 'local'} section={section} counts={counts} selected={selected} onSelect={select} />
          ))}
        </div>
        <aside className="repos-aside">
          <h3>Chats started outside Loom</h3>
          {chosen ? (
            <>
              <p className="muted">
                Claude Code sessions in <span className="repos-mono">{chosen.name}</span>. Continue one here.
              </p>
              <OutsideSessions key={chosen.id} projectId={chosen.id} />
            </>
          ) : (
            <p className="muted">Pick a repo to see the Claude Code chats you started in it from a terminal or an IDE.</p>
          )}
        </aside>
      </div>
    </section>
  )
}

function Machine(props: {
  section: MachineSection
  counts: Map<string, JobCount>
  selected: string | null
  onSelect: (project: Project) => void
}) {
  const { section } = props
  const hostStates = useLoom((s) => s.hostStates)
  const startHost = useLoom((s) => s.startHost)
  const showHiddenProjects = useLoom((s) => s.showHiddenProjects)
  const unlinkRoot = useLoom((s) => s.unlinkRoot)
  const removeHost = useLoom((s) => s.removeHost)
  const [error, setError] = useState<string | null>(null)
  const connection = section.hostId === null ? 'connected' : (hostStates[section.hostId]?.connection ?? 'idle')
  const stopped = connection === 'stopped'
  const hostId = section.hostId

  return (
    <section className="repos-machine">
      <header className="repos-machine-head">
        <HostDot connection={connection} />
        <span className="repos-machine-name">{section.name}</span>
        <span className="spacer" />
        <span className="muted">{machineState(section, hostStates)}</span>
        {stopped && hostId && (
          <button className="primary" onClick={() => void startHost(hostId)}>
            Start workspace
          </button>
        )}
        {hostId && (
          <ConfirmButton
            label="Remove"
            confirmLabel="Remove workspace?"
            title="Remove this workspace from Loom (remove its repos and linked folders first)"
            className="ghost small"
            onConfirm={() => {
              setError(null)
              return removeHost(hostId).catch((reason: unknown) => setError(String(reason instanceof Error ? reason.message : reason)))
            }}
          />
        )}
      </header>
      {error && <p className="repos-note error-text">{error}</p>}
      <KerberosRow hostId={hostId} />
      <KubeSection hostId={hostId} />
      {section.roots.map((root) => (
        <div key={root.id} className="repos-root">
          <span className="repos-mono muted" title={root.path}>
            {root.path}
          </span>
          <ConfirmButton
            label="Unlink"
            confirmLabel="Unlink folder?"
            title={`Stop showing the repos in ${root.path} (repos with jobs stay)`}
            className="ghost small"
            onConfirm={() => unlinkRoot(root.id)}
          />
        </div>
      ))}
      {stopped && <p className="repos-note">Stopped. Loom never starts a workspace without you.</p>}
      {section.projects.length === 0 && !stopped && <p className="repos-note">No repos here yet.</p>}
      {section.projects.map((project) => (
        <RepoRow
          key={project.id}
          project={project}
          count={props.counts.get(project.id)}
          readable={readable(section.hostId, hostStates)}
          on={props.selected === project.id}
          onSelect={() => props.onSelect(project)}
        />
      ))}
      {section.roots
        .filter((root) => root.hiddenCount > 0)
        .map((root) => (
          <button key={root.id} className="link repos-hidden" onClick={() => void showHiddenProjects(root.id)}>
            Show {root.hiddenCount} hidden {root.hiddenCount === 1 ? 'repo' : 'repos'} in {root.name}
          </button>
        ))}
    </section>
  )
}

function RepoRow(props: {
  project: Project
  /** Undefined without jobs. */
  count: JobCount | undefined
  readable: boolean
  on: boolean
  onSelect: () => void
}) {
  const { project } = props
  const repo = useLoom((s) => s.repos[project.id])
  const jobs = props.count?.jobs ?? 0
  const openProjectChat = useLoom((s) => s.openProjectChat)
  const newChat = useLoom((s) => s.newChat)
  const showNewJob = useLoom((s) => s.showNewJob)
  const removeProject = useLoom((s) => s.removeProject)
  const working = (props.count?.working ?? 0) > 0
  const linked = project.rootId !== null
  const info = repo?.status === 'ready' ? repo.repo : undefined

  return (
    <div className={`repos-row${props.on ? ' on' : ''}`} style={{ '--repo': projectColour(project.id) } as CSSProperties}>
      <span className="repos-swatch" aria-hidden />
      <button className="repos-name" onClick={props.onSelect} title={project.path}>
        {project.name}
      </button>
      <span className="repos-mono muted">
        {!props.readable ? '' : repo?.status === 'loading' ? '…' : info === null ? 'not a git repo' : (info?.branch ?? 'detached')}
      </span>
      {info && info.changed > 0 && <span className="repos-dirty">{info.changed} changed</span>}
      <span className="spacer" />
      {jobs > 0 && <span className="muted">{jobs === 1 ? '1 job' : `${jobs} jobs`}</span>}
      <button className="small" onClick={() => openProjectChat(project.id)} title="Open the latest conversation">
        Chat
      </button>
      <button className="small" onClick={() => newChat(project.id)} title="Start an empty chat in this repo">
        New chat
      </button>
      <button className="small" onClick={() => showNewJob(project.id)}>
        New job
      </button>
      {working ? (
        <button className="ghost small" disabled title="A job here is still working; stop it or let it finish first">
          {linked ? 'Hide' : 'Remove'}
        </button>
      ) : (
        <ConfirmButton
          label={linked ? 'Hide' : 'Remove'}
          confirmLabel={linked ? 'Hide repo?' : 'Remove repo?'}
          title={linked ? 'Hide this repo (its jobs are kept; Show hidden brings it back)' : 'Remove this repo from Loom'}
          className="ghost small"
          onConfirm={() => removeProject(project.id)}
        />
      )}
    </div>
  )
}
