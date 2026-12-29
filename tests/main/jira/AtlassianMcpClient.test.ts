import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AtlassianMcpClient, NotSignedInError } from '../../../src/main/jira/AtlassianMcpClient'
import { AtlassianOAuthProvider } from '../../../src/main/jira/AtlassianOAuthProvider'
import { OAuthCallbackServer } from '../../../src/main/jira/OAuthCallbackServer'
import { SecretStore } from '../../../src/main/settings/SecretStore'
import { xorEncryptor } from '../../fixtures'

async function bodyOf(request: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of request) body += String(chunk)
  return body
}

/** Atlassian's MCP server and its sign-in, as far as the SDK's client needs them. */
class FakeAtlassian {
  accepted = 'good'
  /** What the token endpoint answers a renewal with. */
  renewal: { status: number; body: object } = { status: 400, body: { error: 'invalid_grant' } }
  sessions = new Set<string>()
  opened = 0
  /** Runs before the server answers a new connection. */
  onOpen: () => Promise<void> = () => Promise.resolve()
  toolCalls = 0
  private readonly server: Server = createServer((request, response) => void this.answer(request, response))

  async listen(): Promise<URL> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    return new URL('/mcp', this.origin)
  }

  close(): void {
    this.server.close()
    this.server.closeAllConnections()
  }

  private get origin(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const json = (status: number, body: object, headers: Record<string, string> = {}) =>
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
    const body = await bodyOf(request)
    if (request.url?.startsWith('/.well-known/oauth-authorization-server')) {
      return void json(200, {
        issuer: this.origin,
        authorization_endpoint: `${this.origin}/authorize`,
        token_endpoint: `${this.origin}/token`,
        registration_endpoint: `${this.origin}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (request.url === '/register') return void json(201, { ...(JSON.parse(body) as object), client_id: 'c1' })
    if (request.url === '/token') return void json(this.renewal.status, this.renewal.body)
    if (request.url !== '/mcp') return void json(404, {})
    if (request.headers.authorization !== `Bearer ${this.accepted}`) return void json(401, {})
    if (request.method !== 'POST') return void json(405, {})
    const message = JSON.parse(body) as { id?: number; method: string; params: { protocolVersion?: string } }
    if (message.method === 'initialize') {
      const session = `s${++this.opened}`
      this.sessions.add(session)
      await this.onOpen()
      const result = { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }
      return void json(200, { jsonrpc: '2.0', id: message.id, result }, { 'mcp-session-id': session })
    }
    if (!this.sessions.has(String(request.headers['mcp-session-id']))) return void json(404, { error: 'Session not found' })
    if (message.id === undefined) return void response.writeHead(202).end()
    this.toolCalls++
    json(200, { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: '{"ok":true}' }] } })
  }
}

describe('AtlassianMcpClient', () => {
  let dir: string
  let atlassian: FakeAtlassian
  let provider: AtlassianOAuthProvider
  let client: AtlassianMcpClient
  let browser: string[]
  let blocker: Server | null

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'loom-mcp-'))
    atlassian = new FakeAtlassian()
    const url = await atlassian.listen()
    // A port that was free a moment ago, for the redirect.
    blocker = createServer()
    await new Promise<void>((resolve) => blocker!.listen(0, 'localhost', resolve))
    const callback = new OAuthCallbackServer((blocker.address() as AddressInfo).port)
    browser = []
    const secrets = await SecretStore.open(join(dir, 's.bin'), xorEncryptor())
    provider = new AtlassianOAuthProvider(secrets, callback.redirectUrl, (opened) => browser.push(opened))
    client = new AtlassianMcpClient(provider, callback, url)
  })

  afterEach(async () => {
    await client.close()
    blocker?.close()
    atlassian.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  const signedInWith = (token: string) =>
    provider.saveTokens({ access_token: token, refresh_token: 'r', token_type: 'Bearer' })

  it('opens one connection for calls made at the same time', async () => {
    signedInWith('good')
    await expect(Promise.all([client.callTool('a', {}), client.callTool('b', {})])).resolves.toEqual([{ ok: true }, { ok: true }])
    expect(atlassian.opened).toBe(1)
  })

  it('opens a new session when the server has forgotten the old one', async () => {
    signedInWith('good')
    await client.callTool('a', {})
    atlassian.sessions.clear()
    await expect(client.callTool('b', {})).resolves.toEqual({ ok: true })
    expect([atlassian.opened, atlassian.toolCalls]).toEqual([2, 2])
  })

  it('counts a refused renewal as signed out, without opening the browser', async () => {
    signedInWith('expired')
    await expect(client.callTool('a', {})).rejects.toThrow(NotSignedInError)
    expect(browser).toEqual([])
  })

  it('keeps the sign-in when renewing it fails on the server', async () => {
    signedInWith('expired')
    atlassian.renewal = { status: 503, body: {} }
    await expect(client.callTool('a', {})).rejects.toThrow("Couldn't renew")
    expect(provider.hasTokens()).toBe(true)
    expect(browser).toEqual([])
  })

  it('says the port is busy instead of opening a sign-in that could not come back', async () => {
    await expect(client.connect({ interactive: true })).rejects.toThrow('is busy')
    expect(browser).toEqual([])
  })

  it('signs in through the browser', async () => {
    await new Promise((resolve) => blocker!.close(resolve))
    blocker = null
    atlassian.renewal = { status: 200, body: { access_token: 'good', token_type: 'Bearer' } }
    const signingIn = client.connect({ interactive: true })
    await expect.poll(() => browser.length).toBe(1)
    const asked = new URL(browser[0]!)
    await fetch(`${asked.searchParams.get('redirect_uri')}?code=c&state=${asked.searchParams.get('state')}`)
    await signingIn
    await expect(client.callTool('a', {})).resolves.toEqual({ ok: true })
  })

  it('keeps no connection when it is closed while still opening', async () => {
    signedInWith('good')
    await new Promise((resolve) => blocker!.close(resolve))
    blocker = null
    atlassian.onOpen = () => client.close()
    const signingIn = client.connect({ interactive: true })
    await expect(signingIn).rejects.toThrow()
    provider.signOut()
    await expect(client.callTool('a', {})).rejects.toThrow(NotSignedInError)
  })
})
