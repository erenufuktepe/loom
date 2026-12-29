import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AtlassianOAuthProvider } from '../../../src/main/jira/AtlassianOAuthProvider'
import { SecretStore } from '../../../src/main/settings/SecretStore'
import { xorEncryptor } from '../../fixtures'

async function setup() {
  const secrets = await SecretStore.open(join(mkdtempSync(join(tmpdir(), 'loom-oauth-')), 's.bin'), xorEncryptor())
  const opened: string[] = []
  const provider = new AtlassianOAuthProvider(secrets, 'http://localhost:1/cb', (url) => opened.push(url))
  return { secrets, provider, opened }
}

describe('AtlassianOAuthProvider', () => {
  it('registers as a public client with the loopback redirect', async () => {
    const { provider } = await setup()
    expect(provider.clientMetadata).toMatchObject({
      client_name: 'Loom',
      redirect_uris: ['http://localhost:1/cb'],
      token_endpoint_auth_method: 'none',
    })
  })

  it('keeps client info, tokens, verifier and state in the secret store', async () => {
    const { provider } = await setup()
    provider.saveClientInformation({ client_id: 'c1' })
    provider.saveTokens({ access_token: 't', token_type: 'Bearer' })
    provider.saveCodeVerifier('v')
    const state = provider.state()
    expect(provider.clientInformation()).toEqual({ client_id: 'c1' })
    expect(provider.tokens()?.access_token).toBe('t')
    expect(provider.codeVerifier()).toBe('v')
    expect(provider.lastState()).toBe(state)
    expect(provider.hasTokens()).toBe(true)
  })

  it('opens the browser to sign in', async () => {
    const { provider, opened } = await setup()
    provider.mayOpenBrowser = true
    provider.redirectToAuthorization(new URL('https://auth.example/authorize?x=1'))
    expect(opened).toEqual(['https://auth.example/authorize?x=1'])
  })

  it('never opens the browser outside a sign-in, and tells a failed renewal from a refused one', async () => {
    const { provider, opened } = await setup()
    const url = new URL('https://auth.example/authorize')
    provider.saveTokens({ access_token: 't', refresh_token: 'r', token_type: 'Bearer' })
    expect(() => provider.redirectToAuthorization(url)).toThrow("Couldn't renew")
    provider.invalidateCredentials('tokens')
    provider.redirectToAuthorization(url)
    expect(opened).toEqual([])
  })

  it('forgets everything on sign out, and only tokens when told to', async () => {
    const { provider } = await setup()
    provider.saveClientInformation({ client_id: 'c1' })
    provider.saveTokens({ access_token: 't', token_type: 'Bearer' })
    provider.invalidateCredentials('tokens')
    expect(provider.hasTokens()).toBe(false)
    expect(provider.clientInformation()).toBeDefined()
    provider.signOut()
    expect(provider.clientInformation()).toBeUndefined()
    expect(() => provider.codeVerifier()).toThrow()
  })
})
