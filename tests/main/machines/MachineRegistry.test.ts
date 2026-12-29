import { spawn, type ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { CoderCli } from '../../../src/main/machines/CoderCli'
import type { HostStore } from '../../../src/main/machines/HostStore'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import {
  connectThroughCli,
  MachineRegistry,
  type MachineTools,
  WorkspaceStoppedError,
} from '../../../src/main/machines/MachineRegistry'
import type { SftpLike, SshSession } from '../../../src/main/machines/SshSession'
import { Git } from '../../../src/main/git/Git'
import { FileService } from '../../../src/main/files/FileService'
import { WorktreeManager } from '../../../src/main/git/WorktreeManager'
import { RepoScanner } from '../../../src/main/projects/RepoScanner'
import type { CoderWorkspace, Host, HostState } from '../../../src/shared/models'

const host: Host = { id: 'h1', kind: 'coder', address: 'alice/dev', agent: null, label: 'dev' }

class FakeCli extends CoderCli {
  statuses: CoderWorkspace['status'][] = ['running']
  started: string[] = []
  listCalls = 0
  failure: Error | null = null

  constructor() {
    super(() => Promise.reject(new Error('no real CLI in tests')))
  }

  override async workspaces(): Promise<CoderWorkspace[]> {
    this.listCalls++
    if (this.failure) throw this.failure
    const status = this.statuses.length > 1 ? this.statuses.shift()! : this.statuses[0]!
    return [{ workspace: host.address, status, agents: ['main'] }]
  }

  startFailure: Error | null = null

  override async start(workspace: string): Promise<void> {
    this.started.push(workspace)
    if (this.startFailure) throw this.startFailure
  }
}

function fakeSession() {
  const listeners: (() => void)[] = []
  const sftp = { realpath: () => Promise.resolve('/home/alice') } as unknown as SftpLike
  const session = {
    exec: vi.fn(),
    sftp: () => Promise.resolve(sftp),
    close: vi.fn(() => listeners.splice(0).forEach((listener) => listener())),
    onClose: (listener: () => void) => {
      listeners.push(listener)
    },
  } satisfies SshSession
  return session
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

function fakeClock() {
  let time = 0
  let nextId = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => time,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++
        pending.set(id, { at: time + ms, fn })
        return id
      },
      clearTimeout: (id: unknown) => {
        pending.delete(id as number)
      },
    },
    async advance(ms: number) {
      const end = time + ms
      for (;;) {
        await flush()
        const due = [...pending].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        pending.delete(due[0])
        time = due[1].at
        due[1].fn()
      }
      time = end
      await flush()
    },
  }
}

function localTools(): MachineTools {
  const machine = new LocalMachine()
  const git = new Git(machine)
  return {
    machine,
    git,
    files: new FileService(machine, git),
    worktrees: new WorktreeManager(machine, git, '/tmp/wt'),
    scanner: new RepoScanner(machine),
  }
}

function setup(options: { connectTools?: (host: Host) => Promise<MachineTools> } = {}) {
  const cli = new FakeCli()
  const clock = fakeClock()
  const sessions: ReturnType<typeof fakeSession>[] = []
  const connect = vi.fn(async () => {
    const session = fakeSession()
    sessions.push(session)
    return session
  })
  const states: HostState[] = []
  const local = localTools()
  const hosts = { get: (id: string) => (id === host.id ? host : null) } as unknown as HostStore
  const registry = new MachineRegistry({
    hosts,
    cli,
    local,
    connect,
    connectTools: options.connectTools,
    emit: (state) => states.push(state),
    now: clock.now,
    timers: clock.timers,
  })
  return { registry, cli, clock, connect, sessions, states, local }
}

describe('MachineRegistry', () => {
  it('returns the local tools without touching the network', async () => {
    const { registry, cli, connect, local } = setup()
    expect(await registry.tools(null)).toBe(local)
    expect(registry.connected(null)).toBe(true)
    expect(cli.listCalls).toBe(0)
    expect(connect).not.toHaveBeenCalled()
  })

  it('connects a running workspace once and builds tools with the remote worktree base', async () => {
    const { registry, connect, states } = setup()
    const [first, second] = await Promise.all([registry.tools(host.id), registry.tools(host.id)])
    expect(first).toBe(second)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect).toHaveBeenCalledWith(host)
    expect(first.machine.hostId).toBe(host.id)
    expect(await registry.tools(host.id)).toBe(first)
    expect(registry.connected(host.id)).toBe(true)
    expect(states.map((state) => state.connection)).toEqual(['connecting', 'connected'])
    expect(registry.states()).toEqual([{ hostId: host.id, connection: 'connected', message: null }])
    expect((first.worktrees as unknown as { baseDir: string }).baseDir).toBe('/home/alice/.loom/worktrees')
  })

  it('throws WorkspaceStoppedError for a stopped workspace and never connects', async () => {
    const { registry, cli, connect, states } = setup()
    cli.statuses = ['stopped']
    const error = await registry.tools(host.id).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WorkspaceStoppedError)
    expect((error as WorkspaceStoppedError).hostId).toBe(host.id)
    expect((error as Error).message).toBe('alice/dev is stopped.')
    expect(connect).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'stopped', message: 'alice/dev is stopped.' })
    expect(registry.connected(host.id)).toBe(false)
  })

  it('shows a workspace Coder is starting as starting and does not connect until it runs', async () => {
    const { registry, cli, connect, states } = setup()
    cli.statuses = ['starting', 'running']
    await expect(registry.tools(host.id)).rejects.toThrow("alice/dev is starting. Try again once it's running.")
    expect(connect).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({
      hostId: host.id,
      connection: 'starting',
      message: "alice/dev is starting. Try again once it's running.",
    })
    await registry.tools(host.id)
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['failed' as const, 'alice/dev failed in Coder. Check it there, then try again.'],
    ['other' as const, "alice/dev isn't running. Check it in Coder, then try again."],
  ])('refuses to connect to a %s workspace and shows it unreachable', async (status, message) => {
    const { registry, cli, connect, states } = setup()
    cli.statuses = [status]
    await expect(registry.tools(host.id)).rejects.toThrow(message)
    expect(connect).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'unreachable', message })
  })

  it('emits unreachable and rethrows when the workspace list fails, then retries on the next call', async () => {
    const { registry, cli, connect, states } = setup()
    cli.failure = new Error("Can't reach Coder. Are you connected to the VPN? dial tcp: timeout")
    await expect(registry.tools(host.id)).rejects.toThrow('dial tcp: timeout')
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'unreachable', message: cli.failure.message })
    cli.failure = null
    await registry.tools(host.id)
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('emits unreachable when connecting fails', async () => {
    const { registry, connect, states } = setup()
    connect.mockRejectedValueOnce(new Error('handshake failed'))
    await expect(registry.tools(host.id)).rejects.toThrow('handshake failed')
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'unreachable', message: 'handshake failed' })
  })

  it('closes an idle connection after 10 minutes without holds', async () => {
    const { registry, clock, sessions, states } = setup()
    await registry.tools(host.id)
    await clock.advance(599_999)
    expect(sessions[0]!.close).not.toHaveBeenCalled()
    await clock.advance(1)
    expect(sessions[0]!.close).toHaveBeenCalled()
    expect(registry.connected(host.id)).toBe(false)
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'idle', message: null })
  })

  it('keeps a held connection open and starts the idle clock on release', async () => {
    const { registry, clock, sessions } = setup()
    await registry.tools(host.id)
    const release = registry.hold(host.id)
    await clock.advance(3_600_000)
    expect(sessions[0]!.close).not.toHaveBeenCalled()
    release()
    release()
    await clock.advance(599_999)
    expect(sessions[0]!.close).not.toHaveBeenCalled()
    await clock.advance(1)
    expect(sessions[0]!.close).toHaveBeenCalled()
  })

  it('reconnects after the connection drops and reports the loss', async () => {
    const { registry, connect, sessions, states } = setup()
    const first = await registry.tools(host.id)
    sessions[0]!.close()
    expect(states.at(-1)).toEqual({
      hostId: host.id,
      connection: 'unreachable',
      message: 'Lost the connection to alice/dev',
    })
    expect(registry.connected(host.id)).toBe(false)
    const second = await registry.tools(host.id)
    expect(second).not.toBe(first)
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('tells listeners when a connection drops, but not when it closes for being idle', async () => {
    const { registry, clock, sessions } = setup()
    const lost: string[] = []
    registry.onConnectionLost((hostId) => lost.push(hostId))
    await registry.tools(host.id)
    await clock.advance(600_000)
    expect(sessions[0]!.close).toHaveBeenCalled()
    expect(lost).toEqual([])
    await registry.tools(host.id)
    sessions[1]!.close()
    expect(lost).toEqual([host.id])
  })

  it('starts a workspace and polls every 3 seconds until it runs', async () => {
    const { registry, cli, clock, states } = setup()
    cli.statuses = ['starting', 'starting', 'running']
    const started = registry.start(host.id)
    await clock.advance(0)
    expect(cli.started).toEqual(['alice/dev'])
    expect(cli.listCalls).toBe(1)
    await clock.advance(3000)
    expect(cli.listCalls).toBe(2)
    await clock.advance(3000)
    await started
    expect(cli.listCalls).toBe(3)
    expect(states.map((state) => state.connection)).toEqual(['starting', 'idle'])
  })

  it('reports stopped, not unreachable, when start fails and the workspace is still stopped', async () => {
    const { registry, cli, states } = setup()
    cli.statuses = ['stopped']
    cli.startFailure = new Error('quota exceeded')
    await expect(registry.start(host.id)).rejects.toThrow('quota exceeded')
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'stopped', message: 'quota exceeded' })
  })

  it('reports unreachable with the start error when start fails and the workspace list fails too', async () => {
    const { registry, cli, states } = setup()
    cli.startFailure = new Error('quota exceeded')
    cli.failure = new Error("Can't reach Coder. Are you connected to the VPN? dial tcp: timeout")
    await expect(registry.start(host.id)).rejects.toThrow('quota exceeded')
    expect(states.at(-1)).toEqual({ hostId: host.id, connection: 'unreachable', message: 'quota exceeded' })
    expect(cli.listCalls).toBe(1)
  })

  it('gives up starting after 5 minutes', async () => {
    const { registry, cli, clock, states } = setup()
    cli.statuses = ['starting']
    const started = registry.start(host.id).catch((error: unknown) => error)
    await clock.advance(300_000)
    expect(await started).toEqual(new Error("alice/dev didn't start within 5 minutes."))
    expect(states.at(-1)?.connection).toBe('unreachable')
  })

  it('uses connectTools in place of SSH but still checks the status', async () => {
    const stand = localTools()
    const connectTools = vi.fn(() => Promise.resolve(stand))
    const { registry, cli, connect } = setup({ connectTools })
    expect(await registry.tools(host.id)).toBe(stand)
    expect(connect).not.toHaveBeenCalled()
    cli.statuses = ['stopped']
    registry.closeAll()
    await expect(registry.tools(host.id)).rejects.toBeInstanceOf(WorkspaceStoppedError)
    expect(connectTools).toHaveBeenCalledTimes(1)
  })

  it('closeAll closes every session', async () => {
    const { registry, sessions } = setup()
    await registry.tools(host.id)
    registry.closeAll()
    expect(sessions[0]!.close).toHaveBeenCalled()
    expect(registry.connected(host.id)).toBe(false)
  })
})

describe('connectThroughCli', () => {
  class ExitingCli extends CoderCli {
    child: ChildProcess | null = null

    override openStdio(): Promise<ChildProcess> {
      this.child = spawn(process.execPath, ['-e', "process.stderr.write('dial tcp: i/o timeout'); process.exit(1)"])
      return Promise.resolve(this.child)
    }
  }

  it('rejects with the mapped CLI message when the tunnel exits before SSH is ready', async () => {
    await expect(connectThroughCli(new ExitingCli(vi.fn()), host)).rejects.toThrow(
      "Can't reach Coder. Are you connected to the VPN? dial tcp: i/o timeout",
    )
  })
})

describe('MachineRegistry with a server of yours', () => {
  const server: Host = { id: 's1', kind: 'ssh', address: 'ada@box', agent: null, label: 'lab box' }
  const setupServer = () => {
    const cli = new FakeCli()
    const session = fakeSession()
    const states: HostState[] = []
    const open = vi.fn(() => Promise.resolve(session))
    const registry = new MachineRegistry({
      hosts: { get: () => server } as unknown as HostStore,
      cli,
      local: localTools(),
      servers: { open },
      emit: (state) => states.push(state),
    })
    return { cli, session, states, open, registry }
  }

  it('connects once, without asking Coder, and says its name when the connection drops', async () => {
    const { cli, session, states, open, registry } = setupServer()
    await Promise.all([registry.tools('s1'), registry.tools('s1')])
    expect(open).toHaveBeenCalledTimes(1)
    expect(cli.listCalls).toBe(0)
    session.close()
    expect(states.at(-1)).toEqual({ hostId: 's1', connection: 'unreachable', message: 'Lost the connection to lab box' })
  })

  it('disconnects without calling it lost, and never starts a server', async () => {
    const { session, registry } = setupServer()
    const lost = vi.fn()
    registry.onConnectionLost(lost)
    await registry.tools('s1')
    registry.disconnect('s1')
    expect(session.close).toHaveBeenCalled()
    expect(lost).not.toHaveBeenCalled()
    expect(registry.states()).toEqual([])
    await expect(registry.start('s1')).rejects.toThrow("can't start lab box")
  })
})
