import { useLoom } from '../state/store'
import { GitHubPanel } from './GitHubPanel'
import { CloseIcon } from './Icons'
import { JiraPanel } from './JiraPanel'
import { StandupPanel } from './StandupPanel'

/** The secondary side bar: Jira cards, pull requests and the standup. */
export function RightPanel() {
  const toggleRightPanel = useLoom((s) => s.toggleRightPanel)
  return (
    <aside className="right-bar">
      <header className="side-head">
        <span className="side-title">Work</span>
        <span className="spacer" />
        <button className="icon-button" onClick={toggleRightPanel} title="Hide (Ctrl+Alt+B)">
          <CloseIcon />
        </button>
      </header>
      <div className="right-scroll">
        <JiraPanel />
        <GitHubPanel />
        <StandupPanel />
      </div>
    </aside>
  )
}
