import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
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

  constructor(
    private readonly provider: AtlassianOAuthProvider,
    private readonly callback: OAuthCallbackServer,
    private readonly serverUrl = new URL(ATLASSIAN_MCP_URL),
  ) {}

  async connect({ interactive }: { interactive: boolean }): Promise<void> {
    if (this.client) return
    if (!interactive && !this.provider.hasTokens()) throw new NotSignedInError()

    // Listen before connecting: when the browser already has a session, the redirect comes back fast.
    const code = interactive ? this.callback.waitForCode(() => this.provider.lastState()) : null
    code?.catch(() => {})
    const transport = this.transport()
    try {
      this.client = await this.open(transport)
      this.callback.cancel('Already signed in')
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) {
        this.callback.cancel()
        throw error
      }
      if (!code) throw new NotSignedInError()
      await transport.finishAuth(await code)
      this.client = await this.open(this.transport())
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.client) await this.connect({ interactive: false })
    const result = await this.client!.callTool({ name, arguments: args })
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

  async close(): Promise<void> {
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
