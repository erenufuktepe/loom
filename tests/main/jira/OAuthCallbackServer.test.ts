import { get } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { OAuthCallbackServer } from '../../../src/main/jira/OAuthCallbackServer'

const PORT = 47699

describe('OAuthCallbackServer', () => {
  const server = new OAuthCallbackServer(PORT)
  afterEach(() => server.cancel())

  const visit = async (query: string) => {
    // Give the server a moment to start listening.
    for (let i = 0; i < 20; i++) {
      try {
        const response = await fetch(`http://localhost:${PORT}/oauth/callback?${query}`)
        await response.text()
        return response
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    }
    throw new Error('server never came up')
  }

  it('uses a localhost redirect URL', () => {
    expect(server.redirectUrl).toBe(`http://localhost:${PORT}/oauth/callback`)
  })

  it('resolves with the code when the state matches', async () => {
    const code = server.waitForCode(() => 's1')
    const response = await visit('code=abc&state=s1')
    expect(response.status).toBe(200)
    await expect(code).resolves.toBe('abc')
  })

  it('ignores a redirect with the wrong state and keeps waiting', async () => {
    const code = server.waitForCode(() => 's1')
    expect((await visit('code=evil&state=other')).status).toBe(400)
    await visit('code=good&state=s1')
    await expect(code).resolves.toBe('good')
  })

  it('survives a request whose target is not a URL', async () => {
    const code = server.waitForCode(() => 's1')
    await visit('state=other')
    const status = await new Promise((resolve, reject) => {
      get({ port: PORT, host: 'localhost', path: '//' }, (response) => resolve(response.resume().statusCode)).on('error', reject)
    })
    expect(status).toBe(404)
    await visit('code=good&state=s1')
    await expect(code).resolves.toBe('good')
  })

  it('rejects when the provider reports an error', async () => {
    const code = server.waitForCode(() => 's1')
    code.catch(() => {})
    await visit('error=access_denied&error_description=User%20said%20no&state=s1')
    await expect(code).rejects.toThrow('User said no')
  })

  it('rejects when cancelled and on timeout', async () => {
    const cancelled = server.waitForCode(() => 's1')
    server.cancel('stop')
    await expect(cancelled).rejects.toThrow('stop')
    await expect(server.waitForCode(() => 's1', 20)).rejects.toThrow('timed out')
  })
})
