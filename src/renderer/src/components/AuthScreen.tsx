import { useLoom } from '../state/store'

export function AuthScreen() {
  const auth = useLoom((s) => s.auth)
  const checkAuth = useLoom((s) => s.checkAuth)
  const bypassAuth = useLoom((s) => s.bypassAuth)
  const loadError = useLoom((s) => s.loadError)
  const loadApp = useLoom((s) => s.loadApp)

  if (loadError !== null) {
    return (
      <div className="splash">
        <h1>Loom</h1>
        <p>Couldn't load your repos and jobs.</p>
        <pre className="error-text">{loadError}</pre>
        <div className="row">
          <button className="primary" onClick={() => void loadApp()}>
            Try again
          </button>
        </div>
      </div>
    )
  }

  if (auth.status === 'checking') {
    return (
      <div className="splash">
        <h1>Loom</h1>
        <p className="muted">Checking your Claude Code login…</p>
      </div>
    )
  }

  return (
    <div className="splash">
      <h1>Loom</h1>
      {auth.status === 'not-logged-in' ? (
        <>
          <p>Claude Code isn't logged in on this computer.</p>
          <p className="muted">
            Open a terminal, run <code>claude</code>, then type <code>/login</code>. Come back here when it's done.
          </p>
        </>
      ) : (
        <>
          <p>Couldn't start Claude Code.</p>
          {auth.status === 'error' && <pre className="error-text">{auth.message}</pre>}
        </>
      )}
      <div className="row">
        <button className="primary" onClick={() => void checkAuth()}>
          Check again
        </button>
        <button onClick={bypassAuth}>Continue anyway</button>
      </div>
    </div>
  )
}
