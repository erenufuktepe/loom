import { useMemo } from 'react'
import type { Job, Project } from '@shared/models'
import { jobLabel } from '../state/jobLabel'
import { useLoom } from '../state/store'
import { ConfirmButton } from './ConfirmButton'
import { GitHubPanel } from './GitHubPanel'
import { JiraPanel } from './JiraPanel'
import { StatusDot } from './StatusDot'

export function Sidebar() {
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

  return (
    <nav className="sidebar">
      <header className="sidebar-head">
        <span className="brand">Loom</span>
        <button className="ghost" onClick={() => void addProject()} title="Add a project folder">
          + Project
        </button>
      </header>
      <JiraPanel />
      <GitHubPanel />
      <div className="sidebar-scroll">
        {projects.length > 0 && <div className="section-label">Projects</div>}
        {projects.map((project) => (
          <ProjectGroup key={project.id} project={project} jobs={jobsByProject.get(project.id) ?? []} />
        ))}
      </div>
    </nav>
  )
}

function ProjectGroup({ project, jobs }: { project: Project; jobs: Job[] }) {
  const activeJobId = useLoom((s) => s.activeJobId)
  const openJob = useLoom((s) => s.openJob)
  const showNewJob = useLoom((s) => s.showNewJob)
  const removeProject = useLoom((s) => s.removeProject)
  const removeJob = useLoom((s) => s.removeJob)
  const activities = useLoom((s) => s.activities)

  return (
    <section className="project">
      <div className="project-head" title={project.path}>
        <span className="project-name">{project.name}</span>
        <ConfirmButton label="×" confirmLabel="Remove?" title="Remove project" onConfirm={() => removeProject(project.id)} />
        <button className="ghost small" onClick={() => showNewJob(project.id)} title="New job in this project">
          +
        </button>
      </div>
      <ul className="job-list">
        {jobs.map((job) => {
          const label = jobLabel(job, activities[job.id])
          return (
            <li key={job.id} className={job.id === activeJobId ? 'job active' : 'job'}>
              <button className="job-open" onClick={() => void openJob(job.id)}>
                <StatusDot status={job.status} title={label.line} />
                <span className="job-title">{job.title}</span>
                {label.short && <span className={`job-label ${label.short.replace(' ', '-')}`}>{label.short}</span>}
              </button>
              <ConfirmButton label="×" confirmLabel="Delete?" title="Delete job" onConfirm={() => removeJob(job.id)} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
