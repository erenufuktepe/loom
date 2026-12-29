import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AtlassianOAuthProvider } from './AtlassianOAuthProvider'
import type { OAuthCallbackServer } from './OAuthCallbackServer'

export const ATLASSIAN_MCP_URL = 'https://mcp.atlassian.com/v2/mcp'

/** What JiraService needs: call a tool, get its parsed result. Faked in tests. */
export interface ToolCaller {
  connect(options: { interactive: boolean }): Promise<void>
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>
  close(): Promise<void>
}

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in to Atlassian')
  }
}

/**
 * MCP client for Atlassian's hosted server. Signs in through the browser the
 * first time (interactive), then reuses and refreshes the stored tokens.
 */
export class AtlassianMcpClient implements ToolCaller {
  private client: Client | null = null
  /** A connection being opened with the stored sign-in, shared by the calls that need it. */
  private connecting: Promise<void> | null = null

  /** Counts `close` calls, so a connection still opening then isn't kept. */
  private closes = 0

  constructor(
    private readonly provider: AtlassianOAuthProvider,
    private readonly callback: OAuthCallbackServer,
    private readonly serverUrl = new URL(ATLASSIAN_MCP_URL),
  ) {}

  async connect({ interactive }: { interactive: boolean }): Promise<void> {
    if (this.client) return
    if (interactive) return this.signIn()
    this.connecting ??= this.reconnect().finally(() => (this.connecting = null))
    return this.connecting
  }

  /** Opens a connection with the stored sign-in; never opens the browser. */
  private async reconnect(): Promise<void> {
    if (!this.provider.hasTokens()) throw new NotSignedInError()
    try {
      await this.openAndKeep(this.transport())
    } catch (error) {
      throw error instanceof UnauthorizedError ? new NotSignedInError() : error
    }
  }

  /** Signing out or cancelling meanwhile wins: the connection isn't kept. */
  private async openAndKeep(transport: StreamableHTTPClientTransport, closes = this.closes): Promise<void> {
    const client = await this.open(transport)
    if (closes === this.closes) {
      this.client = client
      return
    }
    await client.close()
    throw new Error('The connection to Jira was closed.')
  }

  private async signIn(): Promise<void> {
    // Listen before connecting: when the browser already has a session, the redirect comes back fast.
    const code = this.callback.waitForCode(() => this.provider.lastState())
    this.provider.mayOpenBrowser = true
    // Cancelled, or the port is busy: signing in in the browser would lead nowhere.
    code.catch(() => (this.provider.mayOpenBrowser = false))
    const transport = this.transport()
    const { closes } = this
    try {
      await this.openAndKeep(transport, closes)
      this.callback.cancel('Already signed in')
    } catch (error) {
      // With the listener gone, why it went is the reason to show.
      if (error instanceof UnauthorizedError || !this.provider.mayOpenBrowser) {
        await transport.finishAuth(await code)
        this.provider.mayOpenBrowser = false
        await this.openAndKeep(this.transport(), closes)
        return
      }
      this.callback.cancel()
      throw error
    } finally {
      this.provider.mayOpenBrowser = false
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.client) await this.connect({ interactive: false })
    const result = await this.call(name, args)
    const text = (result.content as { type: string; text?: string }[])
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('\n')
    if (process.env.LOOM_DEBUG_JIRA) console.log(`[jira] ${name}`, JSON.stringify(result).slice(0, 4000))
    if (result.isError) throw new Error(text || `${name} failed`)
    if (result.structuredContent) return result.structuredContent
    try {
      return JSON.parse(text) as unknown
    } catch {
      return text
    }
  }

  /** The server forgets a session after a while (404, before running anything): then a new one is opened, once. */
  private async call(name: string, args: Record<string, unknown>) {
    const client = this.client!
    try {
      return await client.callTool({ name, arguments: args })
    } catch (error) {
      if (!(error instanceof StreamableHTTPError && error.code === 404)) throw error
      if (this.client === client) this.client = null
      void client.close().catch(() => {})
      await this.connect({ interactive: false })
      return this.client!.callTool({ name, arguments: args })
    }
  }

  async close(): Promise<void> {
    this.closes++
    this.callback.cancel()
    const client = this.client
    this.client = null
    await client?.close()
  }

  private transport(): StreamableHTTPClientTransport {
    return new StreamableHTTPClientTransport(this.serverUrl, { authProvider: this.provider })
  }

  private async open(transport: StreamableHTTPClientTransport): Promise<Client> {
    const client = new Client({ name: 'loom', version: '0.1.0' })
    await client.connect(transport)
    return client
  }
}
