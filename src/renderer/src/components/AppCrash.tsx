import { Component, type ReactNode } from 'react'
import { Splash } from './Splash'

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
      <Splash title="Something broke" note="Your jobs keep running. Reload to see them again." detail={this.state.error.message} alert>
        <button className="primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </Splash>
    )
  }
}
