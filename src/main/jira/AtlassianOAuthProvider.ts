import { randomBytes } from 'node:crypto'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import type { SecretStore } from '../settings/SecretStore'

const KEYS = {
  client: 'atlassian.client',
  tokens: 'atlassian.tokens',
  verifier: 'atlassian.verifier',
  state: 'atlassian.state',
} as const

/**
 * The MCP SDK drives the OAuth flow (discovery, dynamic client registration,
 * PKCE, refresh); this class keeps its state in the encrypted SecretStore and
 * sends the user to the browser.
 */
export class AtlassianOAuthProvider implements OAuthClientProvider {
  /**
   * On only while the user is signing in. Otherwise the SDK would open the browser on its own when the sign-in can't be
   * renewed, with nothing listening for the answer.
   */
  mayOpenBrowser = false

  constructor(
    private readonly secrets: SecretStore,
    readonly redirectUrl: string,
    private readonly openBrowser: (url: string) => void,
  ) {}

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Loom',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }
  }

  state(): string {
    const state = randomBytes(16).toString('hex')
    this.secrets.set(KEYS.state, state)
    return state
  }

  lastState(): string | undefined {
    return this.secrets.get<string>(KEYS.state)
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.secrets.get(KEYS.client)
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.secrets.set(KEYS.client, info)
  }

  tokens(): OAuthTokens | undefined {
    return this.secrets.get(KEYS.tokens)
  }

  saveTokens(tokens: OAuthTokens): void {
    this.secrets.set(KEYS.tokens, tokens)
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    if (this.mayOpenBrowser) return this.openBrowser(authorizationUrl.toString())
    // A refused renewal has dropped the tokens by now; with them still here it was the network or a server error.
    if (this.tokens()?.refresh_token) throw new Error("Couldn't renew the Jira sign-in. Try again in a moment.")
  }

  saveCodeVerifier(verifier: string): void {
    this.secrets.set(KEYS.verifier, verifier)
  }

  codeVerifier(): string {
    const verifier = this.secrets.get<string>(KEYS.verifier)
    if (!verifier) throw new Error('No sign-in in progress')
    return verifier
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all') this.signOut()
    else if (scope === 'client') this.secrets.delete(KEYS.client)
    else if (scope === 'tokens') this.secrets.delete(KEYS.tokens)
    else if (scope === 'verifier') this.secrets.delete(KEYS.verifier)
  }

  hasTokens(): boolean {
    return Boolean(this.tokens())
  }

  signOut(): void {
    this.secrets.delete(KEYS.client, KEYS.tokens, KEYS.verifier, KEYS.state)
  }
}
