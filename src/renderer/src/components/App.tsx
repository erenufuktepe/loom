import { useEffect } from 'react'
import { runShortcut } from '../state/commands'
import { tabKey, windowTitle } from '../state/editors'
import { useOverlay } from '../state/overlay'
import { IS_MAC, shortcutOf } from '../state/shortcuts'
import { useLoom } from '../state/store'
import { AppSidebar } from './AppSidebar'
import { AuthScreen } from './AuthScreen'
import { CommandPalette } from './CommandPalette'
import { EditorArea } from './EditorArea'
import { ErrorBoundary } from './ErrorBoundary'
import { HomeView } from './HomeView'
import { ShortcutsDialog } from './ShortcutsDialog'
import { StatusBar } from './StatusBar'

/** The sidebar, then Home or the open tab, above the status bar. */
export function App() {
  const auth = useLoom((s) => s.auth)
  const bypassed = useLoom((s) => s.authBypassed)
  if (auth.status !== 'ok' && !bypassed) return <AuthScreen />
  return <Workbench />
}

function Workbench() {
  const sideBarOpen = useLoom((s) => s.sideBarOpen)
  const homeOpen = useLoom((s) => s.homeOpen)
  const overlay = useOverlay((s) => s.open)
  useShortcuts()
  return (
    <div className="workbench">
      {/* macOS puts the window buttons inside the window: this strip holds them, as in VS Code. */}
      {IS_MAC && <TitleBar />}
      <div className="workbench-main">
        {sideBarOpen && <AppSidebar />}
        <main className="editor-area">
          <ErrorBoundary>{homeOpen ? <HomeView /> : <EditorArea />}</ErrorBoundary>
        </main>
      </div>
      <StatusBar />
      {overlay === 'palette' && <CommandPalette />}
      {overlay === 'shortcuts' && <ShortcutsDialog />}
    </div>
  )
}

/** The shortcuts that work everywhere (`state/shortcuts.ts`). */
function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const hit = event.isComposing ? null : shortcutOf(event, IS_MAC)
      if (!hit) return
      const overlay = useOverlay.getState()
      const { activeJobId, homeOpen } = useLoom.getState()
      const closing = hit.id === 'close-tab'
      // A code editor has its own find.
      const inEditor = event.target instanceof Element && event.target.closest('.cm-editor') !== null
      if (hit.id === 'find' && (!activeJobId || homeOpen || inEditor)) return
      event.preventDefault()
      event.stopPropagation()
      const cycling = hit.id === 'next-tab' || hit.id === 'previous-tab'
      if (event.repeat && !cycling) return
      if (overlay.open) {
        overlay.close()
        if (closing || (hit.id === 'palette' && overlay.open === 'palette')) return
      }
      runShortcut(hit)
    }
    // Before the views see the key: Ctrl+Tab in the message box would also accept Claude's suggestion.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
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
