import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { LoomServices, remoteOpenUrl } from '../../src/main/LoomServices'
import type { LoomDatabase } from '../../src/main/db/LoomDatabase'
import type { HostStore } from '../../src/main/machines/HostStore'
import { machineTools, type MachineRegistry } from '../../src/main/machines/MachineRegistry'
import { ServerProblemError, type SshServers } from '../../src/main/machines/SshServers'
import type { Host, ServerInput } from '../../src/shared/models'
import { FakeHost, FakeJiraAuth, fakeQuery, FakeToolCaller, memoryDatabase } from '../fixtures'
import { machine, machinesFor } from '../fixtures/services'

const input: ServerInput = { address: ' ada@box ', label: '', identityFile: null }

describe('LoomServices with servers of yours', () => {
  const refused = new ServerProblemError({ kind: 'sign-in', user: 'ada', password: true, keyFile: null, message: 'No.' }, true)
  let now: number
  let servers: Record<'check' | 'open' | 'remember' | 'forget', Mock<(...args: unknown[]) => Promise<never>>>
  let database: LoomDatabase
  let hosts: HostStore
  let machines: MachineRegistry
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>

  beforeEach(() => {
    now = 1_000_000
    servers = {
      check: vi.fn(() => Promise.resolve({ hostKey: 'ssh-ed25519 SHA256:x', secret: { password: 'pw' } } as never)),
      open: vi.fn(() => Promise.reject(refused)),
      remember: vi.fn(),
      forget: vi.fn(),
    }
    database = memoryDatabase()
    const built = machinesFor(database, machineTools(machine, tmpdir()), { servers })
    ;({ hosts, machines } = built)
    services = new LoomServices({
      database,
      queryFn: fakeQuery({}).queryFn,
      host: new FakeHost(),
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      now: () => now,
      servers: servers as unknown as SshServers,
      ...built,
    })
    handlers = services.handlers()
  })
  afterEach(() => services.shutdown())

  it('adds a server once it could sign in, keeping its password apart from it', async () => {
    const result = await handlers['hosts.connect'](input)
    const { host } = result as { ok: true; host: Host }
    expect(host).toMatchObject({ kind: 'ssh', address: 'ada@box', label: 'box', hostKey: 'ssh-ed25519 SHA256:x' })
    expect(servers.remember).toHaveBeenCalledWith(host.id, { password: 'pw' })
    // Adding it again changes that one.
    await handlers['hosts.connect']({ ...input, label: 'lab' })
    expect(hosts.list()).toMatchObject([{ id: host.id, label: 'lab' }])
    await handlers['hosts.remove'](host.id)
    expect(servers.forget).toHaveBeenCalledWith(host.id)
    expect(hosts.list()).toEqual([])
  })

  it('answers with what the server needs, and adds nothing', async () => {
    servers.check.mockRejectedValue(refused)
    await expect(handlers['hosts.connect'](input)).resolves.toEqual({ ok: false, problem: refused.problem })
    expect(hosts.list()).toEqual([])
  })

  it('refuses the address of another server, and a new address while a chat there is open', async () => {
    const details = { label: 'box', identityFile: null, hostKey: null }
    const box = hosts.saveServer({ ...details, address: 'ada@box' })
    hosts.saveServer({ ...details, address: 'ada@other', label: 'other' })
    const taken = await handlers['hosts.connect']({ ...input, hostId: box.id, address: 'ada@other' })
    expect(taken).toMatchObject({ ok: false, problem: { message: 'ada@other is already in Loom as other.' } })
    machines.hold(box.id)
    const busy = await handlers['hosts.connect']({ ...input, hostId: box.id, address: 'ada@new' })
    expect(busy).toMatchObject({ ok: false, problem: { message: expect.stringContaining('still open') } })
    expect(servers.check).not.toHaveBeenCalled()
  })

  it("doesn't sign in again by itself after the server refused, until you try again", async () => {
    const box = hosts.saveServer({ address: 'ada@box', label: 'box', identityFile: null, hostKey: null })
    database.prepare('INSERT INTO project_roots (id, name, path, created_at, host_id) VALUES (?, ?, ?, ?, ?)').run('r', 'repos', '/r', 1, box.id)
    await services.connectMachines()
    now += 3_600_000
    await services.connectMachines()
    expect(servers.open).toHaveBeenCalledTimes(1)
    await handlers['hosts.reconnect'](box.id)
    expect(servers.open).toHaveBeenCalledTimes(2)
  })
})

describe('remoteOpenUrl', () => {
  it("opens a server's folder through VS Code's Remote - SSH", () => {
    const host: Host = { id: 'h', kind: 'ssh', address: 'ada@box', agent: null, label: 'box' }
    expect(remoteOpenUrl(host, '/home/ada/my repo')).toBe('vscode://vscode-remote/ssh-remote+ada%40box/home/ada/my%20repo')
  })
})
