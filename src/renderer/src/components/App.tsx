import { useEffect } from 'react'
import { tabKey, windowTitle } from '../state/editors'
import { useLoom } from '../state/store'
import { ActivityBar } from './ActivityBar'
import { AuthScreen } from './AuthScreen'
import { EditorArea } from './EditorArea'
import { ErrorBoundary } from './ErrorBoundary'
import { PrimarySideBar } from './PrimarySideBar'
import { RightPanel } from './RightPanel'
import { Sash } from './Sash'
import { StatusBar } from './StatusBar'

// macOS puts the window buttons inside the window, so it gets VS Code's title bar strip to hold them.
const IS_MAC = navigator.userAgent.includes('Macintosh')

/** VS Code's layout: activity bar, side bar, editor tabs, a secondary side bar on the right, status bar. */
export function App() {
  const auth = useLoom((s) => s.auth)
  const bypassed = useLoom((s) => s.authBypassed)
  const sideBarOpen = useLoom((s) => s.sideBarOpen)
  const rightPanelOpen = useLoom((s) => s.rightPanelOpen)
  useShortcuts()
  if (auth.status !== 'ok' && !bypassed) return <AuthScreen />
  return (
    <div className="workbench">
      {IS_MAC && <TitleBar />}
      <div className="workbench-main">
        <ActivityBar />
        {sideBarOpen && (
          <>
            <PrimarySideBar />
            <Sash side="left" />
          </>
        )}
        <main className="editor-area">
          <ErrorBoundary>
            <EditorArea />
          </ErrorBoundary>
        </main>
        {rightPanelOpen && (
          <>
            <Sash side="right" />
            <RightPanel />
          </>
        )}
      </div>
      <StatusBar />
    </div>
  )
}

/** VS Code's keys: Ctrl/Cmd+B side bar, Ctrl/Cmd+Alt+B right side bar, Ctrl/Cmd+Shift+E/G views, Ctrl/Cmd+W close tab. */
function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const state = useLoom.getState()
      const key = event.key.toLowerCase()
      const run = (action: () => void) => {
        event.preventDefault()
        action()
      }
      if (key === 'b' && event.altKey) run(state.toggleRightPanel)
      else if (key === 'b' && !event.shiftKey) run(state.toggleSideBar)
      else if (key === 'e' && event.shiftKey) run(() => state.setSideView('explorer'))
      else if (key === 'g' && event.shiftKey) run(() => state.setSideView('scm'))
      else if (key === 'j' && event.shiftKey) run(() => state.setSideView('jobs'))
      else if (key === 'w' && state.activeTab) run(() => state.closeTab(state.activeTab!))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

function TitleBar() {
  const title = useLoom((s) =>
    windowTitle(
      s.tabs.find((tab) => tabKey(tab) === s.activeTab),
      (jobId) => s.jobs[jobId]?.title,
    ),
  )
  return (
    <header className="titlebar">
      <span className="titlebar-title">{title}</span>
    </header>
  )
}
