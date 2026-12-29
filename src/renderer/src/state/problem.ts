import { create } from 'zustand'
import { errorText } from './hosts'

interface ProblemState {
  /** Why the last action nobody waited for failed (Stop, Open folder…); null once dismissed. */
  message: string | null
  show(message: string): void
  dismiss(): void
}

export const useProblem = create<ProblemState>()((set) => ({
  message: null,
  show: (message) => set({ message }),
  dismiss: () => set({ message: null }),
}))

/** The message of a call to main that failed; null for any other error, which isn't something you did. */
export function mainCallProblem(reason: unknown): string | null {
  const message = reason instanceof Error ? reason.message : String(reason)
  return message.startsWith('Error invoking remote method') ? errorText(reason) : null
}

/** Shows failed calls to main that no view handles, which would otherwise look like a click that did nothing. */
export function watchProblems(target: Pick<Window, 'addEventListener'>): void {
  target.addEventListener('unhandledrejection', (event) => {
    const message = mainCallProblem(event.reason)
    if (message) useProblem.getState().show(message)
  })
}
