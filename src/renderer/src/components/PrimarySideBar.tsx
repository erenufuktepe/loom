import { compareKey } from '../state/compare'
import { useLoom, workScope } from '../state/store'
import { ExplorerView } from './ExplorerView'
import { FolderOpenIcon, PlusIcon, RefreshIcon } from './Icons'
import { JobsView } from './JobsView'
import { SourceControlView } from './SourceControlView'

const TITLES = { jobs: 'Jobs', explorer: 'Explorer', scm: 'Source Control' }

export function PrimarySideBar() {
  const view = useLoom((s) => s.sideView)
  return (
    <aside className="side-bar">
      <header className="side-head">
        <span className="side-title">{TITLES[view]}</span>
        <span className="spacer" />
        <SideActions />
      </header>
      {view === 'jobs' ? <JobsView /> : view === 'explorer' ? <ExplorerView /> : <SourceControlView />}
    </aside>
  )
}

function SideActions() {
  const view = useLoom((s) => s.sideView)
  const addProject = useLoom((s) => s.addProject)
  const showNewJob = useLoom((s) => s.showNewJob)
  const hasProjects = useLoom((s) => s.projects.length > 0)
  const loadFiles = useLoom((s) => s.loadFiles)
  const loadChanges = useLoom((s) => s.loadChanges)
  const busy = useLoom((s) => {
    const scope = workScope(s)
    if (!scope) return false
    const key = compareKey(scope)
    return (view === 'explorer' ? s.files[key] : s.changes[key])?.status === 'loading'
  })

  if (view === 'jobs') {
    return (
      <>
        {hasProjects && (
          <button className="icon-button" onClick={() => showNewJob(null)} title="New job">
            <PlusIcon />
          </button>
        )}
        <button className="icon-button" onClick={() => void addProject()} title="Add a project folder">
          <FolderOpenIcon />
        </button>
      </>
    )
  }
  return (
    <button
      className="icon-button"
      disabled={busy}
      title="Refresh"
      onClick={() => {
        const scope = workScope(useLoom.getState())
        if (!scope) return
        // The Explorer's change letters come from the change list.
        if (view === 'explorer') void loadFiles(scope)
        void loadChanges(scope)
      }}
    >
      <span className={busy ? 'spin' : undefined}>
        <RefreshIcon />
      </span>
    </button>
  )
}
