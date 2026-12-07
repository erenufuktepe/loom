import { useLoom } from '../state/store'
import { StatusDot } from './StatusDot'

export function JobTabs() {
  const openJobIds = useLoom((s) => s.openJobIds)
  const jobs = useLoom((s) => s.jobs)
  const activeJobId = useLoom((s) => s.activeJobId)
  const openJob = useLoom((s) => s.openJob)
  const closeTab = useLoom((s) => s.closeTab)
  const showNewJob = useLoom((s) => s.showNewJob)
  const projects = useLoom((s) => s.projects)

  return (
    <div className="tabs" role="tablist">
      {openJobIds.map((jobId) => {
        const job = jobs[jobId]
        if (!job) return null
        return (
          <div key={jobId} className={jobId === activeJobId ? 'tab active' : 'tab'} role="tab">
            <button className="tab-open" onClick={() => void openJob(jobId)}>
              <StatusDot status={job.status} />
              <span>{job.title}</span>
            </button>
            <button className="tab-close" onClick={() => closeTab(jobId)} aria-label="Close tab">
              ×
            </button>
          </div>
        )
      })}
      {projects.length > 0 && (
        <button className="ghost tab-new" onClick={() => showNewJob(null)} title="New job">
          +
        </button>
      )}
    </div>
  )
}
