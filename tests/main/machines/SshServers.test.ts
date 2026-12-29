import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fingerprintOf } from '../../../src/main/machines/hostKeys'
import { ServerProblemError, SshServers } from '../../../src/main/machines/SshServers'
import type { Host, ServerInput, ServerProblem } from '../../../src/shared/models'
import { sshServer, type TestServer, type TestServerOptions } from '../../fixtures/sshServer'

const input: ServerInput = { address: 'ada@box', label: '', identityFile: null }

describe('SshServers', () => {
  let folder: string
  let server: TestServer
  let secrets: Map<string, unknown>
  /** What known_hosts has for the server. */
  let known: string
  let keyFiles: string[]

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'loom-ssh-'))
    secrets = new Map()
    known = ''
    keyFiles = []
  })
  afterEach(() => {
    server?.close()
    rmSync(folder, { recursive: true, force: true })
  })

  async function listen(options: TestServerOptions): Promise<SshServers> {
    server = await sshServer(options)
    return new SshServers({
      agent: null,
      secrets: {
        get: <T>(key: string) => secrets.get(key) as T | undefined,
        set: (key, value) => void secrets.set(key, value),
        delete: (...keys) => keys.forEach((key) => secrets.delete(key)),
      },
      run: (command) =>
        command === 'ssh'
          ? Promise.resolve(
              ['hostname 127.0.0.1', `port ${server.port}`, 'user ada', ...keyFiles.map((file) => `identityfile ${file}`)].join('\n'),
            )
          : known
            ? Promise.resolve(known)
            : Promise.reject(new Error('not found')),
    })
  }

  const trustServer = () => (known = `box ${server.hostKey.type} ${server.hostKey.key}\n`)
  const fingerprint = () => fingerprintOf(Buffer.from(server.hostKey.key, 'base64'))
  const problemOf = (attempt: Promise<unknown>): Promise<ServerProblem> =>
    attempt.then(
      () => Promise.reject(new Error('It connected')),
      (error: unknown) => {
        if (error instanceof ServerProblemError) return error.problem
        throw error
      },
    )

  it('sends nothing to a server whose key it has never seen, and connects once you trust that key', async () => {
    const servers = await listen({ accepts: ({ method }) => method === 'password' })
    const problem = await problemOf(servers.check({ ...input, password: 'pw' }, null))
    expect(problem).toMatchObject({ kind: 'unknown-key', fingerprint: fingerprint() })
    expect(server.attempts).toEqual([])
    await expect(servers.check({ ...input, password: 'pw', trust: fingerprint() }, null)).resolves.toEqual({
      hostKey: fingerprint(),
      secret: { password: 'pw' },
    })
  })

  it('refuses another key than the trusted one, or than the one in known_hosts', async () => {
    const servers = await listen({ accepts: () => true })
    const other = Buffer.from(utils.generateKeyPairSync('ed25519').public.split(' ')[1]!, 'base64')
    const trusted: Host = { id: 'h1', kind: 'ssh', address: 'ada@box', agent: null, label: 'box', hostKey: fingerprintOf(other) }
    expect(await problemOf(servers.open(trusted))).toMatchObject({ kind: 'changed-key', fingerprint: fingerprint() })
    known = `box ssh-ed25519 ${other.toString('base64')}\n`
    // Trusting it in Loom doesn't overrule known_hosts.
    expect(await problemOf(servers.check({ ...input, trust: fingerprint() }, null))).toMatchObject({ kind: 'failed' })
    expect(server.attempts).toEqual([])
  })

  it('asks for a password when the server takes one, and says when it was wrong', async () => {
    const servers = await listen({ accepts: (attempt) => attempt.method === 'password' && attempt.password === 'right' })
    trustServer()
    expect(await problemOf(servers.check(input, null))).toMatchObject({ kind: 'sign-in', user: 'ada', password: true, keyFile: null })
    const wrong = await problemOf(servers.check({ ...input, password: 'wrong' }, null))
    expect(wrong.message).toContain("didn't accept that password")
    await expect(servers.check({ ...input, password: 'right' }, null)).resolves.toEqual({ hostKey: null, secret: { password: 'right' } })
  })

  it('signs in with a key file, asking for the passphrase of a locked one', async () => {
    const servers = await listen({ accepts: ({ method }) => method === 'publickey', methods: ['publickey'] })
    trustServer()
    expect(await problemOf(servers.check(input, null))).toMatchObject({ kind: 'failed' })
    const locked = join(folder, 'locked')
    writeFileSync(locked, utils.generateKeyPairSync('ed25519', { passphrase: 'open', cipher: 'aes256-ctr', rounds: 1 }).private)
    keyFiles = [locked]
    expect(await problemOf(servers.check(input, null))).toMatchObject({ kind: 'sign-in', password: false, keyFile: locked })
    expect((await problemOf(servers.check({ ...input, passphrase: 'no' }, null))).message).toContain("doesn't open the key")
    await expect(servers.check({ ...input, passphrase: 'open' }, null)).resolves.toMatchObject({ secret: { passphrase: 'open' } })
  })

  it('never sends a stored password to another server', async () => {
    const servers = await listen({ accepts: ({ method }) => method === 'password' })
    trustServer()
    const stored: Host = { id: 'h1', kind: 'ssh', address: 'ada@old', agent: null, label: 'old', hostKey: null }
    servers.remember('h1', { password: 'pw' })
    expect(await problemOf(servers.check(input, stored))).toMatchObject({ kind: 'sign-in' })
    expect(server.attempts).not.toContain('password pw')
    await servers.check({ ...input, address: 'ada@old' }, stored)
    expect(server.attempts).toContain('password pw')
    servers.forget('h1')
    expect(secrets.size).toBe(0)
  })

  it('refuses servers Loom could not work on', async () => {
    const servers = await listen({ accepts: () => true, system: 'MINGW64_NT-10.0' })
    trustServer()
    expect((await problemOf(servers.check(input, null))).message).toContain('not Windows')
    server.close()
    const split = await listen({ accepts: () => true, sameFolders: false })
    trustServer()
    expect((await problemOf(split.check(input, null))).message).toContain('other folders')
  })

  it("explains a server that isn't there and an address that isn't one", async () => {
    const servers = await listen({ accepts: () => true })
    server.close()
    expect((await problemOf(servers.check(input, null))).message).toContain('refuses connections')
    expect((await problemOf(servers.check({ ...input, address: '-oProxyCommand=x' }, null))).message).toContain('Write the server as')
  })
})
