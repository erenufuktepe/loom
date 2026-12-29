import type { LoomEvent } from '@shared/models'

/** Follows the open approvals: `changed` gets how many jobs need you, and whether another one just started to. */
export class Attention {
  /** The job of each open request. */
  private readonly requests = new Map<string, string>()
  private count = 0

  constructor(private readonly changed: (count: number, more: boolean) => void) {}

  apply(event: LoomEvent): void {
    if (event.type === 'permission') this.requests.set(event.request.id, event.request.jobId)
    else if (event.type === 'permission-resolved') this.requests.delete(event.requestId)
    else return
    const count = new Set(this.requests.values()).size
    if (count === this.count) return
    const more = count > this.count
    this.count = count
    this.changed(count, more)
  }
}
