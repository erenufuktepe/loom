import { useEffect, useState } from 'react'
import type { AuthView } from '../state/hosts'
import { useLoom } from '../state/store'
import { Splash } from './Splash'

/** Before the app opens: this computer's Claude Code login, or why Loom couldn't load. */
export function AuthScreen() {
  const auth = useLoom((s) => s.auth)
  const checkAuth = useLoom((s) => s.checkAuth)
  const bypassAuth = useLoom((s) => s.bypassAuth)
  const loadError = useLoom((s) => s.loadError)
  const loadApp = useLoom((s) => s.loadApp)
  // Checking again keeps the last answer on screen, so the steps don't vanish while you follow them.
  const [shown, setShown] = useState<AuthView>(auth)
  if (auth.status !== 'checking' && auth !== shown) setShown(auth)
  const checking = auth.status === 'checking'
  const loggedOut = auth.status === 'not-logged-in'

  // Coming back from the terminal checks by itself.
  useEffect(() => {
    if (!loggedOut) return
    const check = () => void checkAuth()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [loggedOut, checkAuth])

  if (loadError !== null) {
    return (
      <Splash title="Couldn't load your repos and jobs" detail={loadError}>
        <button className="primary" onClick={() => void loadApp()}>
          Try again
        </button>
      </Splash>
    )
  }

  if (shown.status === 'checking') return <Splash title="Loom" note="Checking your Claude Code login…" busy />

  const actions = (
    <>
      <button className="primary" onClick={() => void checkAuth()} disabled={checking}>
        {checking ? 'Checking…' : 'Check again'}
      </button>
      <button className="ghost" onClick={bypassAuth} title="Your repos and chats open, but Claude can't answer yet">
        Continue anyway
      </button>
    </>
  )
  if (shown.status === 'error') {
    return (
      <Splash title="Claude Code didn't start" note="Loom runs every job with it, so nothing can run until it starts." detail={shown.message}>
        {actions}
      </Splash>
    )
  }
  return (
    <Splash
      title="Log in to Claude Code"
      note="Loom uses the Claude Code login on this computer, and there isn't one yet."
      steps={
        <ol className="splash-steps">
          <li>
            Open a terminal and run <code>claude</code>
          </li>
          <li>
            Type <code>/login</code> and follow it in your browser
          </li>
          <li>Come back here</li>
        </ol>
      }
    >
      {actions}
    </Splash>
  )
}
