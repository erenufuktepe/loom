import { useMemo, useState } from 'react'
import type { Job, Project } from '@shared/models'
import { jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { ConfirmButton } from './ConfirmButton'
import { ChevronIcon, PlusIcon, SourceControlIcon } from './Icons'
import { StatusDot } from './StatusDot'

/** Projects as collapsible sections, each with its jobs. */
export function JobsView() {
  const projects = useLoom((s) => s.projects)
  const jobs = useLoom((s) => s.jobs)
  const addProject = useLoom((s) => s.addProject)

  const jobsByProject = useMemo(() => {
    const grouped = new Map<string, Job[]>()
    for (const job of Object.values(jobs).sort((a, b) => b.createdAt - a.createdAt)) {
      grouped.set(job.projectId, [...(grouped.get(job.projectId) ?? []), job])
    }
    return grouped
  }, [jobs])

  if (projects.length === 0) {
    return (
      <div className="side-empty">
        <p>No projects yet. Add a folder to start jobs in it.</p>
        <button className="primary" onClick={() => void addProject()}>
          Add project
        </button>
      </div>
    )
  }
  return (
    <div className="side-scroll">
      {projects.map((project) => (
        <ProjectGroup key={project.id} project={project} jobs={jobsByProject.get(project.id) ?? []} />
      ))}
    </div>
  )
}

function ProjectGroup({ project, jobs }: { project: Project; jobs: Job[] }) {
  const [open, setOpen] = useState(true)
  const activeJobId = useLoom((s) => s.activeJobId)
  const openJob = useLoom((s) => s.openJob)
  const showNewJob = useLoom((s) => s.showNewJob)
  const removeProject = useLoom((s) => s.removeProject)
  const removeJob = useLoom((s) => s.removeJob)
  const openProject = useLoom((s) => s.openProject)
  const projectOn = useLoom((s) => s.activeJobId === null && s.activeProjectId === project.id)
  const activities = useLoom((s) => s.activities)

  return (
    <section className="pane-section">
      <div className={projectOn ? 'pane-head on' : 'pane-head'} title={project.path}>
        <button className="pane-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronIcon open={open} />
          <span className="pane-title">{project.name}</span>
        </button>
        <span className="pane-actions">
          <button className="icon-button" onClick={() => showNewJob(project.id)} title="New job in this project">
            <PlusIcon />
          </button>
          <button
            className="icon-button"
            onClick={() => openProject(project.id)}
            title={`Uncommitted changes in ${project.path}`}
          >
            <SourceControlIcon />
          </button>
          <ConfirmButton label="×" confirmLabel="Remove?" title="Remove project" className="icon-button" onConfirm={() => removeProject(project.id)} />
        </span>
      </div>
      {open && (
        <ul className="job-list">
          {jobs.length === 0 && (
            <li className="list-note">
              <button className="link" onClick={() => showNewJob(project.id)}>
                Start a job
              </button>
            </li>
          )}
          {jobs.map((job) => {
            const label = jobLabel(job, activities[job.id])
            return (
              <li key={job.id} className={job.id === activeJobId ? 'job active' : 'job'}>
                <button className="job-open" onClick={() => void openJob(job.id)}>
                  <StatusDot status={job.status} title={label.line} />
                  <span className="job-title">{job.title}</span>
                  {label.short && <span className={`job-label ${label.short.replace(' ', '-')}`}>{label.short}</span>}
                </button>
                <ConfirmButton label="×" confirmLabel="Delete?" title="Delete job" className="icon-button reveal" onConfirm={() => removeJob(job.id)} />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
