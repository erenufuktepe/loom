import { useMemo, useState, type ReactNode } from 'react'
import type { Host, Job, Project, ProjectRoot } from '@shared/models'
import { connectionText, errorText } from '../state/hosts'
import { jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { ConfirmButton } from './ConfirmButton'
import { ChevronIcon, FolderOpenIcon, LinkFolderIcon, PlayIcon, PlusIcon, RefreshIcon, SourceControlIcon } from './Icons'
import { HostDot, StatusDot } from './StatusDot'
import { TitleInput } from './TitleInput'

/**
 * This computer's linked folders and projects first, as they always were; then one section per Coder workspace
 * holding its own linked folders and projects the same way. Each project lists its jobs.
 */
export function JobsView() {
  const projects = useLoom((s) => s.projects)
  const roots = useLoom((s) => s.roots)
  const hosts = useLoom((s) => s.hosts)
  const jobs = useLoom((s) => s.jobs)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)

  const jobsByProject = useMemo(() => {
    const grouped = new Map<string, Job[]>()
    for (const job of Object.values(jobs).sort((a, b) => b.createdAt - a.createdAt)) {
      grouped.set(job.projectId, [...(grouped.get(job.projectId) ?? []), job])
    }
    return grouped
  }, [jobs])

  if (projects.length === 0 && roots.length === 0 && hosts.length === 0) {
    return (
      <div className="side-empty">
        <p>No projects yet. Link the folder that holds your repos, or add a single project folder.</p>
        <button className="primary" onClick={() => showLocationPicker('root')}>
          Link a folder of repos
        </button>
        <button onClick={() => showLocationPicker('project')}>Add project</button>
      </div>
    )
  }
  const on = (hostId: string | null) => ({
    roots: roots.filter((root) => root.hostId === hostId),
    projects: projects.filter((project) => project.hostId === hostId),
  })
  return (
    <div className="side-scroll">
      <MachineGroup {...on(null)} jobsByProject={jobsByProject} />
      {hosts.map((host) => {
        const group = on(host.id)
        return (
          <HostSection key={host.id} host={host} empty={group.roots.length === 0 && group.projects.length === 0}>
            <MachineGroup {...group} jobsByProject={jobsByProject} />
          </HostSection>
        )
      })}
    </div>
  )
}

/** One machine's linked folders with their repos, then its projects added on their own. */
function MachineGroup({ roots, projects, jobsByProject }: { roots: ProjectRoot[]; projects: Project[]; jobsByProject: Map<string, Job[]> }) {
  const rootIds = new Set(roots.map((root) => root.id))
  const standalone = projects.filter((project) => !project.rootId || !rootIds.has(project.rootId))
  return (
    <>
      {roots.map((root) => (
        <RootSection
          key={root.id}
          root={root}
          projects={projects.filter((project) => project.rootId === root.id)}
          jobsByProject={jobsByProject}
        />
      ))}
      {standalone.length > 0 && roots.length > 0 && <div className="section-label">Projects</div>}
      {standalone.map((project) => (
        <ProjectGroup key={project.id} project={project} jobs={jobsByProject.get(project.id) ?? []} />
      ))}
    </>
  )
}

/** A Coder workspace: its label, connection dot and state; removing it from Loom is refused while it has projects. */
function HostSection({ host, empty, children }: { host: Host; empty: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const state = useLoom((s) => s.hostStates[host.id])
  const startHost = useLoom((s) => s.startHost)
  const removeHost = useLoom((s) => s.removeHost)
  const connection = state?.connection ?? 'idle'
  const text = connectionText(connection)
  const report = (reason: unknown) => setError(errorText(reason))

  return (
    <section className="host-section">
      <div className="host-head" title={state?.message ?? host.workspace}>
        <button className="pane-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          <HostDot connection={connection} />
          <span className="host-label">{host.label}</span>
          {text && <span className="host-state">{text}</span>}
        </button>
        <span className="pane-actions">
          {connection === 'stopped' && (
            <button
              className="icon-button"
              title={`Start ${host.workspace}`}
              onClick={() => {
                setError(null)
                startHost(host.id).catch(report)
              }}
            >
              <PlayIcon />
            </button>
          )}
          <ConfirmButton
            label="×"
            confirmLabel="Remove?"
            title={`Remove ${host.workspace} from Loom (remove its projects and linked folders first)`}
            className="icon-button"
            onConfirm={() => {
              setError(null)
              return removeHost(host.id).catch(report)
            }}
          />
        </span>
      </div>
      {error && <p className="side-note error-text">{error}</p>}
      {open && (empty ? <p className="side-note">No projects on this workspace yet.</p> : children)}
    </section>
  )
}

function RootSection({ root, projects, jobsByProject }: { root: ProjectRoot; projects: Project[]; jobsByProject: Map<string, Job[]> }) {
  const [open, setOpen] = useState(true)
  const rescanProjects = useLoom((s) => s.rescanProjects)
  const unlinkRoot = useLoom((s) => s.unlinkRoot)
  const showHiddenProjects = useLoom((s) => s.showHiddenProjects)
  return (
    <section className="pane-section">
      <div className="pane-head" title={root.path}>
        <button className="pane-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          <span className="pane-title">{root.name}</span>
        </button>
        <span className="pane-actions">
          <button className="icon-button" onClick={() => void rescanProjects()} title="Look for new repos">
            <RefreshIcon />
          </button>
          <ConfirmButton
            label="×"
            confirmLabel="Unlink?"
            title={`Stop showing the repos in ${root.path}`}
            className="icon-button"
            onConfirm={() => unlinkRoot(root.id)}
          />
        </span>
      </div>
      {open && (
        <>
          {projects.length === 0 && <p className="side-note">No git repos in this folder yet.</p>}
          {projects.map((project) => (
            <ProjectGroup key={project.id} project={project} jobs={jobsByProject.get(project.id) ?? []} nested />
          ))}
          {root.hiddenCount > 0 && (
            <div className="list-note">
              <button className="link" onClick={() => void showHiddenProjects(root.id)}>
                Show {root.hiddenCount} hidden
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** `nested`: a repo of a linked folder — a tree row, collapsed unless it has jobs, and hidden rather than removed. */
function ProjectGroup({ project, jobs, nested = false }: { project: Project; jobs: Job[]; nested?: boolean }) {
  const [open, setOpen] = useState(!nested || jobs.length > 0)
  const activeJobId = useLoom((s) => s.activeJobId)
  const openJob = useLoom((s) => s.openJob)
  const newChat = useLoom((s) => s.newChat)
  const removeProject = useLoom((s) => s.removeProject)
  const removeJob = useLoom((s) => s.removeJob)
  const renameJob = useLoom((s) => s.renameJob)
  const [renaming, setRenaming] = useState<string | null>(null)
  const openProject = useLoom((s) => s.openProject)
  const openProjectChat = useLoom((s) => s.openProjectChat)
  const projectOn = useLoom((s) => s.activeJobId === null && s.activeProjectId === project.id)
  const activities = useLoom((s) => s.activities)
  const working = jobs.some((job) => job.status === 'running' || job.status === 'needs-approval' || job.status === 'queued')

  return (
    <section className={nested ? 'project nested' : 'pane-section'}>
      <div className={`${nested ? 'project-row' : 'pane-head'}${projectOn ? ' on' : ''}`} title={project.path}>
        <button
          className="pane-chevron"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? `Fold ${project.name}` : `Unfold ${project.name}`}
        >
          <ChevronIcon open={open} />
        </button>
        <button
          className="pane-toggle"
          onClick={() => {
            setOpen(true)
            openProjectChat(project.id)
          }}
          title={jobs.length > 0 ? `Open the latest conversation in ${project.name}` : `Start a chat in ${project.name}`}
        >
          <span className={nested ? 'project-name' : 'pane-title'}>{project.name}</span>
          {nested && jobs.length > 0 && <span className="project-count">{jobs.length}</span>}
        </button>
        <span className="pane-actions">
          <button className="icon-button" onClick={() => newChat(project.id)} title="New chat in this project">
            <PlusIcon />
          </button>
          <button className="icon-button" onClick={() => openProject(project.id)} title={`Uncommitted changes in ${project.path}`}>
            <SourceControlIcon />
          </button>
          {nested && working ? (
            <button className="icon-button" disabled title="A job here is still working; stop it or let it finish to hide this repo">
              ×
            </button>
          ) : (
            <ConfirmButton
              label="×"
              confirmLabel={nested ? 'Hide?' : 'Remove?'}
              title={nested ? 'Hide this repo (its jobs are kept)' : 'Remove project'}
              className="icon-button"
              onConfirm={() => removeProject(project.id)}
            />
          )}
        </span>
      </div>
      {open && (
        <ul className="job-list">
          {jobs.length === 0 && (
            <li className="list-note">
              <button className="link" onClick={() => openProjectChat(project.id)}>
                Start a chat
              </button>
            </li>
          )}
          {jobs.map((job) => {
            const label = jobLabel(job, activities[job.id])
            return (
              <li key={job.id} className={job.id === activeJobId ? 'job active' : 'job'}>
                {renaming === job.id ? (
                  <div className="job-open">
                    <StatusDot status={job.status} title={label.line} />
                    <TitleInput
                      title={job.title}
                      onSave={(title) => void renameJob(job.id, title).catch(() => undefined)}
                      onDone={() => setRenaming(null)}
                    />
                  </div>
                ) : (
                  <button className="job-open" onClick={() => void openJob(job.id)}>
                    <StatusDot status={job.status} title={label.line} />
                    <span className="job-title" title="Double-click to rename" onDoubleClick={() => setRenaming(job.id)}>
                      {job.title}
                    </span>
                    {label.short && <span className={`job-label ${label.short.replace(' ', '-')}`}>{label.short}</span>}
                  </button>
                )}
                <ConfirmButton label="×" confirmLabel="Delete?" title="Delete job" className="icon-button reveal" onConfirm={() => removeJob(job.id)} />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function JobsActions() {
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const newChat = useLoom((s) => s.newChat)
  const hasProjects = useLoom((s) => s.projects.length > 0)
  return (
    <>
      {hasProjects && (
        <button className="icon-button" onClick={() => newChat(null)} title="New chat">
          <PlusIcon />
        </button>
      )}
      <button className="icon-button" onClick={() => showLocationPicker('root')} title="Link a folder of repos (each git repo in it becomes a project)">
        <LinkFolderIcon />
      </button>
      <button className="icon-button" onClick={() => showLocationPicker('project')} title="Add a project folder">
        <FolderOpenIcon />
      </button>
    </>
  )
}
