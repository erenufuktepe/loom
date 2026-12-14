import { compareKey } from '../state/compare'
import { useLoom, workScope } from '../state/store'
import { ExplorerView } from './ExplorerView'
import { RefreshIcon } from './Icons'
import { JobsActions, JobsView } from './JobsView'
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
  const loadFiles = useLoom((s) => s.loadFiles)
  const loadChanges = useLoom((s) => s.loadChanges)
  const busy = useLoom((s) => {
    const scope = workScope(s)
    if (!scope) return false
    const key = compareKey(scope)
    return (view === 'explorer' ? s.files[key] : s.changes[key])?.status === 'loading'
  })

  if (view === 'jobs') return <JobsActions />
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
