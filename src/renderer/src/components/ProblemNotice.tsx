import { useProblem } from '../state/problem'
import { CloseIcon } from './Icons'

/** Why the last action failed when the view it came from doesn't say so itself. */
export function ProblemNotice() {
  const message = useProblem((s) => s.message)
  const dismiss = useProblem((s) => s.dismiss)
  if (!message) return null
  return (
    <div className="problem-notice" role="alert">
      <span>{message}</span>
      <button className="icon-button" onClick={dismiss} aria-label="Dismiss" title="Dismiss">
        <CloseIcon size={14} />
      </button>
    </div>
  )
}
