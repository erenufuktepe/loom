import { Component, type ReactNode } from 'react'
import { useLoom } from '../state/store'

interface Props {
  /** What's shown now; a change clears the error, so another view opens after one broke. */
  view: string
  children: ReactNode
}

interface State {
  error: Error | null
}

class Boundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.view !== this.props.view) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="view-problem" role="alert">
        <h2>Something broke in this view</h2>
        <p>Your jobs keep running, and the other pages still open.</p>
        <pre className="splash-detail">{this.state.error.message}</pre>
        <button onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    )
  }
}

/** Around Home and the open tab: a view that breaks says so, and the sidebar still opens another. */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const view = useLoom((s) => (s.homeOpen ? 'home' : (s.activeTab ?? '')))
  return <Boundary view={view}>{children}</Boundary>
}
