export interface QuitQuestion {
  message: string
  detail: string
  confirmLabel: string
}

export interface QuitGuardDeps {
  /** Jobs whose work quitting would cut off. */
  working: () => number
  confirm: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
  now?: () => number
}

/** How long after the system said it's shutting down nothing is asked; one you cancelled is forgotten after that. */
const SYSTEM_END_MS = 60_000

/** Asks before quitting ends working jobs' turns: never when nothing works, and never during a shutdown or log-off. */
export class QuitGuard {
  private confirmed = false
  private asking = false
  private systemEndsAt = -Infinity

  constructor(private readonly deps: QuitGuardDeps) {}

  /** Whether quitting may go on now. If not it has asked, and quits again on a yes. */
  allows(): boolean {
    const working = this.deps.working()
    if (this.confirmed || working === 0 || this.now() - this.systemEndsAt < SYSTEM_END_MS) return true
    if (!this.asking) void this.ask(working)
    return false
  }

  /** The computer is shutting down, restarting or logging you off. */
  systemEnding(): void {
    this.systemEndsAt = this.now()
  }

  private async ask(working: number): Promise<void> {
    this.asking = true
    const sure = await this.deps.confirm(quitQuestion(working)).catch(() => false)
    this.asking = false
    if (!sure) return
    this.confirmed = true
    this.deps.quit()
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

export function quitQuestion(working: number): QuitQuestion {
  const one = working === 1
  return {
    message: `${one ? '1 job is' : `${working} jobs are`} working. Quit anyway?`,
    detail: `Quitting stops ${one ? 'it' : 'them'} where ${one ? 'it is' : 'they are'}. A message after you open Loom again picks the conversation up.`,
    confirmLabel: 'Quit',
  }
}
