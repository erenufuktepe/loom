import { useLoom } from '../state/store'
import { AuthScreen } from './AuthScreen'
import { ErrorBoundary } from './ErrorBoundary'
import { JobTabs } from './JobTabs'
import { JobView } from './JobView'
import { NewJob } from './NewJob'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'

export function App() {
  const auth = useLoom((s) => s.auth)
  const bypassed = useLoom((s) => s.authBypassed)
  if (auth.status !== 'ok' && !bypassed) return <AuthScreen />
  return (
    <div className="shell">
      <Sidebar />
      <main className="workspace">
        <JobTabs />
        <ErrorBoundary>
          <Workspace />
        </ErrorBoundary>
      </main>
      <StatusBar />
    </div>
  )
}

function Workspace() {
  const activeJobId = useLoom((s) => s.activeJobId)
  const newJobProjectId = useLoom((s) => s.newJobProjectId)
  const newJobDraft = useLoom((s) => s.newJobDraft)
  const hasProjects = useLoom((s) => s.projects.length > 0)
  const addProject = useLoom((s) => s.addProject)
  const showNewJob = useLoom((s) => s.showNewJob)

  if (activeJobId) return <JobView key={activeJobId} jobId={activeJobId} />
  if (newJobProjectId) {
    return <NewJob key={`${newJobProjectId}:${newJobDraft?.jiraKey ?? ''}`} projectId={newJobProjectId} draft={newJobDraft} />
  }
  return (
    <div className="empty">
      {hasProjects ? (
        <>
          <p>Pick a job on the left, or start a new one.</p>
          <button className="primary" onClick={() => showNewJob(null)}>
            New job
          </button>
        </>
      ) : (
        <>
          <p>Add a project folder to start.</p>
          <button className="primary" onClick={() => void addProject()}>
            Add project
          </button>
        </>
      )}
    </div>
  )
}
