import { Component, type ReactNode } from 'react'

interface State {
  error: Error | null
}

/** Around the whole app, for a break outside the open view: without it React leaves an empty window. */
export class AppCrash extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="splash" role="alert">
        <h1>Loom</h1>
        <p>Something broke. Your jobs keep running; reloading shows them again.</p>
        <pre className="error-text">{this.state.error.message}</pre>
        <div className="row">
          <button className="primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    )
  }
}
