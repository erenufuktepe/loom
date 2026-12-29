import { randomUUID } from 'node:crypto'
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { PermissionDecision, PermissionRequest } from '@shared/models'

export interface PermissionListener {
  requested(request: PermissionRequest): void
  resolved(request: PermissionRequest): void
}

interface Pending {
  request: PermissionRequest
  resolve: (result: PermissionResult) => void
}

/**
 * Bridges the SDK's canUseTool callback to the UI: each call becomes a pending
 * request the user answers. "Allow for session" remembers the tool per job.
 */
export class PermissionBroker {
  private readonly pending = new Map<string, Pending>()
  private readonly sessionAllows = new Map<string, Set<string>>()

  constructor(
    private readonly listener: PermissionListener,
    private readonly newId: () => string = randomUUID,
  ) {}

  handlerFor(jobId: string): CanUseTool {
    return (toolName, input, options) =>
      this.request(
        { jobId, toolName, input, title: options.title, description: options.description, toolUseId: options.toolUseID },
        options.signal,
      )
  }

  /**
   * Asks the user directly, for a tool that checks for itself (Loom's own tools skip canUseTool). "For this job"
   * covers later asks of the same tool in the job.
   */
  async ask(jobId: string, toolName: string, input: Record<string, unknown>, title?: string): Promise<boolean> {
    const result = await this.request({ jobId, toolName, input, title }, new AbortController().signal)
    return result.behavior === 'allow'
  }

  pendingRequests(): PermissionRequest[] {
    return [...this.pending.values()].map((entry) => entry.request)
  }

  hasPending(jobId: string): boolean {
    return [...this.pending.values()].some((entry) => entry.request.jobId === jobId)
  }

  respond(requestId: string, decision: PermissionDecision): void {
    const entry = this.pending.get(requestId)
    if (!entry) return
    const { request } = entry
    if (decision === 'allow-session') this.allowForSession(request.jobId, request.toolName)
    this.settle(
      requestId,
      decision === 'deny'
        ? { behavior: 'deny', message: 'The user denied this action.' }
        : { behavior: 'allow', updatedInput: request.input },
    )
  }

  /** Denies whatever the job is still waiting on and forgets its session allows. */
  forgetJob(jobId: string): void {
    this.denyPending(jobId)
    this.sessionAllows.delete(jobId)
  }

  /** Denies whatever the job is still waiting on; its session allows stay. */
  denyPending(jobId: string): void {
    for (const [id, entry] of this.pending) {
      if (entry.request.jobId === jobId) this.settle(id, { behavior: 'deny', message: 'The job was stopped.' })
    }
  }

  private request(fields: Omit<PermissionRequest, 'id'>, signal: AbortSignal): Promise<PermissionResult> {
    // An abort that already happened fires no event, so the request would stay open for good.
    if (signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'Cancelled.' })
    if (this.sessionAllows.get(fields.jobId)?.has(fields.toolName)) {
      return Promise.resolve({ behavior: 'allow', updatedInput: fields.input })
    }
    const request: PermissionRequest = { id: this.newId(), ...fields }
    return new Promise((resolve) => {
      this.pending.set(request.id, { request, resolve })
      signal.addEventListener('abort', () => this.settle(request.id, { behavior: 'deny', message: 'Cancelled.' }), {
        once: true,
      })
      this.listener.requested(request)
    })
  }

  private settle(requestId: string, result: PermissionResult): void {
    const entry = this.pending.get(requestId)
    if (!entry) return
    this.pending.delete(requestId)
    entry.resolve(result)
    this.listener.resolved(entry.request)
  }

  private allowForSession(jobId: string, toolName: string): void {
    const tools = this.sessionAllows.get(jobId) ?? new Set<string>()
    tools.add(toolName)
    this.sessionAllows.set(jobId, tools)
  }
}
