import type { CompareScope } from '@shared/models'
import { hostLabel, needsStart } from '../state/hosts'
import { scopeHostId, useLoom } from '../state/store'
import type { WorkSelection } from '../state/workspace'
import { Loading } from './FileNotes'
import { EmptyState } from './Page'

interface NoListProps {
  scope: CompareScope
  what: WorkSelection['pane']
  error: string | null
  onRetry: () => void
  onBrowse?: () => void
}

/** In place of a list that isn't here: still being read, out of reach, or failed. */
export function NoList({ scope, what, error, onRetry, onBrowse }: NoListProps) {
  const hostId = useLoom((s) => scopeHostId(s, scope))
  const stopped = useLoom((s) => needsStart(s.hostStates, hostId))
  const starting = useLoom((s) => (hostId ? s.hostStates[hostId]?.connection === 'starting' : false))
  const host = useLoom((s) => hostLabel(s.hosts, hostId))
  if (stopped) {
    return (
      <EmptyState title={starting ? `${host} is starting` : `${host} is stopped`}>
        The {what} show here once it runs.
      </EmptyState>
    )
  }
  if (error === null) return <Loading>{what === 'changes' ? 'Reading the changes…' : 'Listing the files…'}</Loading>
  if (error.includes('not in a git repository')) {
    return (
      <EmptyState title="No git repository here" action={<button onClick={onBrowse}>Browse the files</button>}>
        Changes are found with git. Run git init in this folder to see them here.
      </EmptyState>
    )
  }
  return (
    <EmptyState title={`Couldn't read the ${what}`} action={<button onClick={onRetry}>Try again</button>}>
      {error}
    </EmptyState>
  )
}
