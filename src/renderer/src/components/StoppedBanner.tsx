import { useState } from 'react'
import { errorText, hostLabel, needsStart } from '../state/hosts'
import { useLoom } from '../state/store'

/**
 * `<workspace> is stopped. [Start]` above a view whose folder lives on a stopped Coder workspace. Loom never starts
 * one on its own; after Start succeeds `onStarted` runs the view's load again.
 */
export function StoppedBanner({ hostId, onStarted }: { hostId: string | null; onStarted?: () => void }) {
  const connection = useLoom((s) => (hostId ? s.hostStates[hostId]?.connection : undefined))
  const shown = useLoom((s) => needsStart(s.hostStates, hostId))
  const label = useLoom((s) => hostLabel(s.hosts, hostId))
  const startHost = useLoom((s) => s.startHost)
  const [error, setError] = useState<string | null>(null)
  if (!hostId || !shown) return null
  const starting = connection === 'starting'

  const start = () => {
    setError(null)
    startHost(hostId).then(
      () => onStarted?.(),
      (reason: unknown) => setError(errorText(reason)),
    )
  }

  return (
    <div className="stopped-banner" role="status">
      <span className="stopped-text">
        {starting ? `Starting ${label}…` : `${label} is stopped.`}
        {error && !starting && <span className="stopped-error"> {error}</span>}
      </span>
      <button className="primary small" disabled={starting} onClick={start}>
        {starting ? 'Starting…' : 'Start'}
      </button>
    </div>
  )
}
