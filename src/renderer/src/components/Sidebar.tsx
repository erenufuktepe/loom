import { useMemo, useState } from 'react'
import type { Job, Project } from '@shared/models'
import { useLoom } from '../state/store'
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
      <div className="sidebar-scroll">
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
        {jobs.map((job) => (
          <li key={job.id} className={job.id === activeJobId ? 'job active' : 'job'}>
            <button className="job-open" onClick={() => void openJob(job.id)}>
              <StatusDot status={job.status} />
              <span className="job-title">{job.title}</span>
            </button>
            <ConfirmButton label="×" confirmLabel="Delete?" title="Delete job" onConfirm={() => removeJob(job.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Two clicks to remove: the first arms it, the second confirms. Leaving disarms. */
function ConfirmButton(props: { label: string; confirmLabel: string; title: string; onConfirm: () => Promise<void> }) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      className={armed ? 'ghost small danger' : 'ghost small reveal'}
      title={props.title}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        if (armed) void props.onConfirm()
        setArmed(!armed)
      }}
    >
      {armed ? props.confirmLabel : props.label}
    </button>
  )
}
