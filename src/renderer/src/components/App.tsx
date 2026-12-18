import { useEffect } from 'react'
import { tabKey, windowTitle } from '../state/editors'
import { useLoom } from '../state/store'
import { AppSidebar } from './AppSidebar'
import { AuthScreen } from './AuthScreen'
import { EditorArea } from './EditorArea'
import { ErrorBoundary } from './ErrorBoundary'
import { HomeView } from './HomeView'
import { isChatsShortcut } from '../state/history'
import { StatusBar } from './StatusBar'

// macOS puts the window buttons inside the window, so it gets VS Code's title bar strip to hold them.
const IS_MAC = navigator.userAgent.includes('Macintosh')

/** The sidebar, then Home or the open tab, above the status bar. */
export function App() {
  const auth = useLoom((s) => s.auth)
  const bypassed = useLoom((s) => s.authBypassed)
  useShortcuts()
  if (auth.status !== 'ok' && !bypassed) return <AuthScreen />
  return <Workbench />
}

function Workbench() {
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

const MAC = navigator.userAgent.includes('Mac')

/** Ctrl/Cmd+B sidebar, Ctrl/Cmd+Shift+H Home, Ctrl+K (Cmd+K on macOS) Chats, Ctrl/Cmd+W close tab. */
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
      if (key === 'b' && !event.shiftKey && !event.altKey) run(state.toggleSideBar)
      else if (key === 'h' && event.shiftKey) run(state.showHome)
      else if (isChatsShortcut(event, MAC)) run(() => state.showHistory())
      else if (key === 'w' && state.activeTab && !state.homeOpen) run(() => state.closeTab(state.activeTab!))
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
