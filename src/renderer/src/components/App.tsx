import { useEffect } from 'react'
import { tabKey, windowTitle } from '../state/editors'
import { useLoom } from '../state/store'
import { ActivityBar } from './ActivityBar'
import { AppSidebar } from './AppSidebar'
import { AuthScreen } from './AuthScreen'
import { EditorArea } from './EditorArea'
import { ErrorBoundary } from './ErrorBoundary'
import { HomeView } from './HomeView'
import { PrimarySideBar } from './PrimarySideBar'
import { RightPanel } from './RightPanel'
import { Sash } from './Sash'
import { StatusBar } from './StatusBar'

// macOS puts the window buttons inside the window, so it gets VS Code's title bar strip to hold them.
const IS_MAC = navigator.userAgent.includes('Macintosh')

/** The home layout (sidebar, Home or the editor area) or the classic one (VS Code's), both above the status bar. */
export function App() {
  const auth = useLoom((s) => s.auth)
  const bypassed = useLoom((s) => s.authBypassed)
  const layout = useLoom((s) => s.layout)
  useShortcuts()
  if (auth.status !== 'ok' && !bypassed) return <AuthScreen />
  return layout === 'home' ? <HomeLayout /> : <ClassicLayout />
}

function HomeLayout() {
  const sideBarOpen = useLoom((s) => s.sideBarOpen)
  const homeOpen = useLoom((s) => s.homeOpen)
  return (
    <div className="workbench">
      {IS_MAC && <TitleBar />}
      <div className="workbench-main">
        {sideBarOpen && <AppSidebar />}
        <main className="editor-area">
          <ErrorBoundary>{homeOpen ? <HomeView /> : <EditorArea />}</ErrorBoundary>
        </main>
      </div>
      <StatusBar />
    </div>
  )
}

/** VS Code's layout: activity bar, side bar, editor tabs, a secondary side bar on the right, status bar. */
function ClassicLayout() {
  const sideBarOpen = useLoom((s) => s.sideBarOpen)
  const rightPanelOpen = useLoom((s) => s.rightPanelOpen)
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
      const classic = state.layout === 'classic'
      if (key === 'b' && event.altKey && classic) run(state.toggleRightPanel)
      else if (key === 'b' && !event.shiftKey && !event.altKey) run(state.toggleSideBar)
      else if (key === 'e' && event.shiftKey && classic) run(() => state.setSideView('explorer'))
      else if (key === 'g' && event.shiftKey && classic) run(() => state.setSideView('scm'))
      else if (key === 'j' && event.shiftKey && classic) run(() => state.setSideView('jobs'))
      else if (key === 'h' && event.shiftKey && !classic) run(state.showHome)
      else if (key === 'w' && state.activeTab && !(state.layout === 'home' && state.homeOpen)) run(() => state.closeTab(state.activeTab!))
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
