import type {
  CanUseTool,
  McpServerConfig,
  Options,
  Query,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
  query,
} from '@anthropic-ai/claude-agent-sdk'
import type { ApprovalMode, EffortLevel } from '@shared/models'
import type { OutgoingImage } from '../jobs/AttachmentStore'
import { MessageNormalizer, type NormalizedMessage } from './MessageNormalizer'
import { MessageQueue } from './MessageQueue'

export type QueryFn = typeof query

export type SessionEvent = NormalizedMessage | { type: 'error'; message: string } | { type: 'closed' }

export interface SessionConfig {
  cwd: string
  resume: string | null
  canUseTool: CanUseTool
  permissionMode: ApprovalMode
  /** Left out: Claude Code's own default model. */
  model?: string
  /** Left out: the model's default effort. */
  effort?: EffortLevel
  claudeExecutable?: string
  /** Starts Claude Code somewhere else (a Coder workspace) instead of the local CLI. */
  spawn?: (options: SpawnOptions) => SpawnedProcess
  extras?: SessionExtras
  /** Folders outside `cwd` Claude can read without asking (the job's attachments). */
  additionalDirectories?: string[]
}

/** What a general chat adds to a session: Loom's own tools and a note on where it runs. */
export interface SessionExtras {
  mcpServers: Record<string, McpServerConfig>
  /** Tools that never go through canUseTool (they ask the user themselves when they need to). */
  allowedTools: string[]
  appendSystemPrompt: string
}

/** What JobManager needs from a session; AgentSession is the real one, tests use fakes. */
export interface Session {
  /** The text may be empty when there are images. */
  send(text: string, images?: OutgoingImage[]): void
  /** Stops the turn and drops messages not started yet; the turn still ends with `turn-end`. */
  interrupt(): Promise<void>
  /** Switches the running process to another permission mode. */
  setPermissionMode(mode: ApprovalMode): Promise<void>
  /** Switches the running process to another model; null is Claude Code's default. */
  setModel(model: string | null): Promise<void>
  /** Changes the running process's effort; null is the model's default. */
  setEffort(effort: EffortLevel | null): Promise<void>
  /** A promise, if any, resolves once the process has ended or didn't in time. */
  close(): void | Promise<void>
}

/** How long the first message waits for MCP servers to connect, and how often it checks. */
export const MCP_WAIT_MS = 15_000
const MCP_POLL_MS = 250

export type SessionFactory = (config: SessionConfig, onEvent: (event: SessionEvent) => void) => Session

/**
 * One long-lived Claude Code conversation in streaming-input mode: the process
 * stays up between turns and each send() is the next user message.
 */
export class AgentSession implements Session {
  private readonly input = new MessageQueue<SDKUserMessage>()
  private readonly abort = new AbortController()
  private readonly normalizer = new MessageNormalizer()
  private readonly query: Query
  /**
   * Messages held until the MCP servers settle: a new process connects them after it starts, and a turn sent sooner
   * runs without them. Null from then on.
   */
  private held: SDKUserMessage[] | null = []

  constructor(
    config: SessionConfig,
    private readonly onEvent: (event: SessionEvent) => void,
    queryFn: QueryFn,
  ) {
    this.query = queryFn({ prompt: this.input, options: AgentSession.options(config, this.abort) })
    void this.mcpSettled().then(() => this.sendHeld())
    void this.pump()
  }

  static options(config: SessionConfig, abortController: AbortController): Options {
    const start: Partial<Options> = config.spawn
      ? { spawnClaudeCodeProcess: config.spawn }
      : { pathToClaudeCodeExecutable: config.claudeExecutable }
    return {
      cwd: config.cwd,
      resume: config.resume ?? undefined,
      abortController,
      canUseTool: config.canUseTool,
      permissionMode: config.permissionMode,
      ...(config.model ? { model: config.model } : {}),
      ...(config.effort ? { effort: config.effort } : {}),
      settingSources: ['user', 'project', 'local'],
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        ...(config.extras ? { append: config.extras.appendSystemPrompt } : {}),
      },
      ...(config.extras ? { mcpServers: config.extras.mcpServers, allowedTools: config.extras.allowedTools } : {}),
      ...(config.additionalDirectories ? { additionalDirectories: config.additionalDirectories } : {}),
      includePartialMessages: true,
      promptSuggestions: true,
      ...start,
    }
  }

  send(text: string, images: OutgoingImage[] = []): void {
    const message: SDKUserMessage = {
      type: 'user',
      message: { role: 'user', content: images.length > 0 ? contentBlocks(text, images) : text },
      parent_tool_use_id: null,
    }
    if (this.held) this.held.push(message)
    else if (!this.input.isClosed) this.input.push(message)
  }

  async interrupt(): Promise<void> {
    if (this.held) {
      // Claude Code hasn't seen the turn, so it has nothing to interrupt and would never report an end.
      const dropped = this.held.splice(0)
      if (dropped.length > 0) this.onEvent({ type: 'turn-end', totalCostUsd: 0, isError: true })
      return
    }
    // The SDK takes this option but its types leave it out; without it, queued follow-ups run after the interrupt.
    const interrupt = this.query.interrupt.bind(this.query) as (options: { cancelQueued: boolean }) => Promise<unknown>
    await interrupt({ cancelQueued: true })
  }

  async setPermissionMode(mode: ApprovalMode): Promise<void> {
    await this.query.setPermissionMode(mode)
  }

  async setModel(model: string | null): Promise<void> {
    await this.query.setModel(model ?? undefined)
  }

  async setEffort(effort: EffortLevel | null): Promise<void> {
    await this.query.applyFlagSettings({ effortLevel: effort })
  }

  close(): Promise<void> {
    if (!this.input.isClosed) this.input.close()
    this.query.close()
    // return() waits for the close to finish: up to 2 s for the process to exit.
    return this.query.return().then(
      () => undefined,
      () => undefined,
    )
  }

  private sendHeld(): void {
    const messages = this.held ?? []
    this.held = null
    if (this.input.isClosed) return
    for (const message of messages) this.input.push(message)
  }

  /** Resolves once no MCP server is still connecting, or after MCP_WAIT_MS; a failed check doesn't hold messages. */
  private async mcpSettled(): Promise<void> {
    const deadline = Date.now() + MCP_WAIT_MS
    const timeLeft = () => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())))
    try {
      while (Date.now() < deadline && !this.abort.signal.aborted && !this.input.isClosed) {
        const servers = await Promise.race([this.query.mcpServerStatus(), timeLeft().then(() => null)])
        if (!servers || !servers.some((server) => server.status === 'pending')) return
        await new Promise((resolve) => setTimeout(resolve, MCP_POLL_MS))
      }
    } catch {
      // An older Claude Code without the status request: send right away.
    }
  }

  private async pump(): Promise<void> {
    try {
      for await (const message of this.query) {
        for (const event of this.normalizer.normalize(message)) this.onEvent(event)
      }
    } catch (error) {
      if (!this.abort.signal.aborted) this.onEvent({ type: 'error', message: errorMessage(error) })
    } finally {
      this.onEvent({ type: 'closed' })
    }
  }
}

/** Images first, as Claude reads them best; an empty text block would be refused. */
function contentBlocks(text: string, images: OutgoingImage[]): Exclude<SDKUserMessage['message']['content'], string> {
  return [
    ...images.map(({ mediaType, data }) => ({
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: mediaType, data },
    })),
    ...(text ? [{ type: 'text' as const, text }] : []),
  ]
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
