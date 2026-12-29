import { Duplex } from 'node:stream'
import type { CoderWorkspace, Host, HostConnection, HostState } from '../../shared/models'
import { FileService } from '../files/FileService'
import { Git } from '../git/Git'
import { WorktreeManager } from '../git/WorktreeManager'
import { CommandError } from '../platform/runCommand'
import { RepoScanner } from '../projects/RepoScanner'
import { CoderMachine } from './CoderMachine'
import { explainCliFailure, type CoderCli } from './CoderCli'
import type { HostStore } from './HostStore'
import type { FileMachine, Machine } from './Machine'
import { connectSsh, type SshSession } from './SshSession'

const IDLE_MS = 10 * 60 * 1000
const START_POLL_MS = 3000
const START_TIMEOUT_MS = 5 * 60 * 1000
/** How much of the tunnel's stderr is kept for the error when it exits early. */
const STDERR_TAIL = 500
/** When SSH fails first, how long to wait for the tunnel's exit, whose message says more. */
const EXIT_GRACE_MS = 2000

export class WorkspaceStoppedError extends Error {
  constructor(
    readonly hostId: string,
    workspace: string,
  ) {
    super(`${workspace} is stopped.`)
  }
}

/** Coder is starting the workspace (someone else clicked Start): not connected to until it runs. */
class WorkspaceStartingError extends Error {
  constructor(workspace: string) {
    super(`${workspace} is starting. Try again once it's running.`)
  }
}

/** The tools for one machine, all bound to it. */
export interface MachineTools {
  machine: Machine
  git: Git
  files: FileService
  worktrees: WorktreeManager
  scanner: RepoScanner
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** Git, files, worktrees and repo scanning, all on `machine`; worktrees go under `worktreesDir`. */
export function machineTools(machine: FileMachine, worktreesDir: string): MachineTools {
  const git = new Git(machine)
  return {
    machine,
    git,
    files: new FileService(machine, git),
    worktrees: new WorktreeManager(machine, git, worktreesDir),
    scanner: new RepoScanner(machine),
  }
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
}

export interface MachineRegistryDeps {
  hosts: Pick<HostStore, 'get'>
  cli: CoderCli
  local: MachineTools
  /** Opens the SSH session; defaults to SSH over `coder ssh --stdio`. */
  connect?: (host: Host) => Promise<SshSession>
  /** Replaces the whole connection step (status checks still run): a local folder standing in for a workspace. */
  connectTools?: (host: Host) => Promise<MachineTools>
  emit: (state: HostState) => void
  now?: () => number
  idleMs?: number
  timers?: Timers
}

interface Connection {
  host: Host
  tools: Promise<MachineTools>
  ready: boolean
  session: SshSession | null
  idleTimer: unknown
}

/**
 * SSH over `coder ssh --stdio`. When the session closes the tunnel is killed; when the tunnel exits first the
 * session is closed. A tunnel that exits before SSH is ready rejects with the CLI's own message.
 */
export async function connectThroughCli(cli: CoderCli, host: Host): Promise<SshSession> {
  const child = await cli.openStdio(cli.stdioTarget(host))
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL)
  })
  const exited = new Promise<never>((_resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code: number | null, signal: string | null) => {
      const message = stderr.trim() || `coder ssh exited (${code ?? signal})`
      reject(new CommandError(explainCliFailure(message), code))
    })
  })
  exited.catch(() => {})
  const connecting = connectSsh(Duplex.from({ readable: child.stdout!, writable: child.stdin! }))
  connecting.catch(() => {})
  let session: SshSession
  try {
    session = await Promise.race([connecting, exited])
  } catch (error) {
    // Usually SSH fails because the tunnel ended; its stderr then says why (VPN, login, unknown workspace).
    let grace: NodeJS.Timeout | undefined
    const tunnelError = await Promise.race([
      exited.catch((exit: unknown) => exit),
      new Promise<null>((resolve) => (grace = setTimeout(() => resolve(null), EXIT_GRACE_MS))),
    ])
    clearTimeout(grace)
    child.kill()
    throw tunnelError && stderr.trim() ? tunnelError : error
  }
  session.onClose(() => child.kill())
  exited.catch(() => session.close())
  return session
}

/** Hands out the tools for each machine and keeps one SSH connection per Coder workspace, opened on demand. */
export class MachineRegistry {
  private readonly connections = new Map<string, Connection>()
  private readonly holds = new Map<string, number>()
  private readonly current = new Map<string, HostState>()
  private readonly lostListeners: ((hostId: string) => void)[] = []
  private readonly now: () => number
  private readonly idleMs: number
  private readonly timers: Timers

  constructor(private readonly deps: MachineRegistryDeps) {
    this.now = deps.now ?? Date.now
    this.idleMs = deps.idleMs ?? IDLE_MS
    this.timers = deps.timers ?? realTimers
  }

  /** Local tools for null; for a workspace, checks it is running, then connects once and reuses the connection. */
  tools(hostId: string | null): Promise<MachineTools> {
    if (hostId === null) return Promise.resolve(this.deps.local)
    const existing = this.connections.get(hostId)
    if (existing) {
      if (existing.ready) this.armIdle(existing)
      return existing.tools
    }
    let host: Host
    try {
      host = this.host(hostId)
    } catch (error) {
      return Promise.reject(error)
    }
    // Registered before opening so `open` can tell whether it is still the current attempt.
    const connection: Connection = {
      host,
      tools: Promise.resolve(this.deps.local),
      ready: false,
      session: null,
      idleTimer: null,
    }
    this.connections.set(hostId, connection)
    connection.tools = this.open(connection)
    return connection.tools
  }

  /** True when tools for the host are ready without any network call. */
  connected(hostId: string | null): boolean {
    return hostId === null || this.connections.get(hostId)?.ready === true
  }

  /** Starts a stopped workspace and waits until Coder reports it running. */
  async start(hostId: string): Promise<void> {
    const host = this.host(hostId)
    this.setState(hostId, 'starting', null)
    try {
      await this.deps.cli.start(host.workspace)
      const deadline = this.now() + START_TIMEOUT_MS
      for (;;) {
        const status = await this.statusOf(host)
        if (status === 'running') break
        if (status === 'failed') throw new Error(`${host.workspace} failed to start.`)
        if (this.now() >= deadline) throw new Error(`${host.workspace} didn't start within 5 minutes.`)
        await new Promise<void>((resolve) => this.timers.setTimeout(resolve, START_POLL_MS))
      }
      this.setState(hostId, 'idle', null)
    } catch (error) {
      // A refused start leaves the workspace stopped: keep offering Start rather than showing it unreachable.
      const status = await this.statusOf(host).catch(() => undefined)
      const stillStopped = status === 'stopped' || status === 'stopping'
      this.setState(hostId, stillStopped ? 'stopped' : 'unreachable', messageOf(error))
      throw error
    }
  }

  private async statusOf(host: Host): Promise<CoderWorkspace['status'] | undefined> {
    return (await this.deps.cli.workspaces()).find((item) => item.workspace === host.workspace)?.status
  }

  /** A job session keeps the host's connection open until the returned release is called. */
  hold(hostId: string | null): () => void {
    if (hostId === null) return () => {}
    this.holds.set(hostId, (this.holds.get(hostId) ?? 0) + 1)
    const connection = this.connections.get(hostId)
    if (connection) this.timers.clearTimeout(connection.idleTimer)
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (this.holds.get(hostId) ?? 1) - 1
      if (left > 0) return void this.holds.set(hostId, left)
      this.holds.delete(hostId)
      const open = this.connections.get(hostId)
      if (open?.ready) this.armIdle(open)
    }
  }

  /** Called when a workspace's connection drops on its own (not when Loom closes it). */
  onConnectionLost(listener: (hostId: string) => void): void {
    this.lostListeners.push(listener)
  }

  states(): HostState[] {
    return [...this.current.values()]
  }

  closeAll(): void {
    const open = [...this.connections.values()]
    this.connections.clear()
    for (const connection of open) {
      this.timers.clearTimeout(connection.idleTimer)
      connection.session?.close()
    }
  }

  private host(hostId: string): Host {
    const host = this.deps.hosts.get(hostId)
    if (!host) throw new Error('This workspace is no longer in Loom.')
    return host
  }

  private async open(connection: Connection): Promise<MachineTools> {
    const { host } = connection
    this.setState(host.id, 'connecting', null)
    try {
      const status = await this.statusOf(host)
      if (status === undefined) throw new Error(`${host.workspace} isn't one of your Coder workspaces.`)
      if (status === 'stopped' || status === 'stopping') throw new WorkspaceStoppedError(host.id, host.workspace)
      // Only a running workspace is connected to: a tunnel to any other could start or wake it without a click.
      if (status === 'starting') throw new WorkspaceStartingError(host.workspace)
      if (status === 'failed') throw new Error(`${host.workspace} failed in Coder. Check it there, then try again.`)
      if (status !== 'running') throw new Error(`${host.workspace} isn't running. Check it in Coder, then try again.`)
      const tools = this.deps.connectTools ? await this.deps.connectTools(host) : await this.openSession(connection)
      if (!this.isCurrent(connection)) throw new Error(`The connection to ${host.workspace} was closed.`)
      connection.ready = true
      this.setState(host.id, 'connected', null)
      this.armIdle(connection)
      return tools
    } catch (error) {
      if (this.isCurrent(connection)) {
        this.connections.delete(host.id)
        if (error instanceof WorkspaceStoppedError) this.setState(host.id, 'stopped', error.message)
        else if (error instanceof WorkspaceStartingError) this.setState(host.id, 'starting', error.message)
        else this.setState(host.id, 'unreachable', messageOf(error))
      }
      connection.session?.close()
      throw error
    }
  }

  private async openSession(connection: Connection): Promise<MachineTools> {
    const { host } = connection
    const session = await (this.deps.connect ?? ((target: Host) => connectThroughCli(this.deps.cli, target)))(host)
    connection.session = session
    session.onClose(() => this.lost(connection))
    const machine = new CoderMachine(host, session)
    const home = await machine.homeDir()
    return machineTools(machine, machine.path.join(home, '.loom', 'worktrees'))
  }

  /** The SSH session closed on its own (network, workspace stopped): forget it so the next call reconnects. */
  private lost(connection: Connection): void {
    if (!this.isCurrent(connection)) return
    this.connections.delete(connection.host.id)
    this.timers.clearTimeout(connection.idleTimer)
    this.setState(connection.host.id, 'unreachable', `Lost the connection to ${connection.host.workspace}`)
    for (const listener of this.lostListeners) listener(connection.host.id)
  }

  /** (Re)starts the idle clock; a held host has none. */
  private armIdle(connection: Connection): void {
    this.timers.clearTimeout(connection.idleTimer)
    connection.idleTimer = null
    if (this.holds.has(connection.host.id)) return
    connection.idleTimer = this.timers.setTimeout(() => {
      if (!this.isCurrent(connection) || this.holds.has(connection.host.id)) return
      this.connections.delete(connection.host.id)
      connection.session?.close()
      this.setState(connection.host.id, 'idle', null)
    }, this.idleMs)
  }

  private isCurrent(connection: Connection): boolean {
    return this.connections.get(connection.host.id) === connection
  }

  private setState(hostId: string, connection: HostConnection, message: string | null): void {
    const state = { hostId, connection, message }
    this.current.set(hostId, state)
    this.deps.emit(state)
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
