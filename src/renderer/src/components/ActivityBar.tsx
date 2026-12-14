import type { ReactNode } from 'react'
import { compareKey } from '../state/compare'
import { useLoom, workScope, type SideView } from '../state/store'
import { FilesIcon, JobsIcon, PanelRightIcon, SourceControlIcon } from './Icons'

export function ActivityBar() {
  const waiting = useLoom((s) => Object.values(s.jobs).filter((job) => job.status === 'needs-approval').length)
  const changed = useLoom((s) => {
    const scope = workScope(s)
    const view = scope ? s.changes[compareKey(scope)] : undefined
    return view && view.status !== 'error' ? (view.files?.length ?? 0) : 0
  })
  const rightPanelOpen = useLoom((s) => s.rightPanelOpen)
  const toggleRightPanel = useLoom((s) => s.toggleRightPanel)

  return (
    <nav className="activity-bar" aria-label="Views">
      <ViewButton view="jobs" label="Jobs (Ctrl+Shift+J)" badge={waiting}>
        <JobsIcon size={24} />
      </ViewButton>
      <ViewButton view="explorer" label="Explorer (Ctrl+Shift+E)">
        <FilesIcon size={24} />
      </ViewButton>
      <ViewButton view="scm" label="Source Control (Ctrl+Shift+G)" badge={changed}>
        <SourceControlIcon size={24} />
      </ViewButton>
      <span className="spacer" />
      <button
        className={rightPanelOpen ? 'activity on' : 'activity'}
        onClick={toggleRightPanel}
        title="Jira and pull requests (Ctrl+Alt+B)"
        aria-pressed={rightPanelOpen}
      >
        <PanelRightIcon size={22} />
      </button>
    </nav>
  )
}

function ViewButton({ view, label, badge = 0, children }: { view: SideView; label: string; badge?: number; children: ReactNode }) {
  const on = useLoom((s) => s.sideBarOpen && s.sideView === view)
  const setSideView = useLoom((s) => s.setSideView)
  return (
    <button className={on ? 'activity on' : 'activity'} onClick={() => setSideView(view, true)} title={label} aria-pressed={on}>
      {children}
      {badge > 0 && <span className="activity-badge">{badge > 99 ? '99+' : badge}</span>}
    </button>
  )
}
