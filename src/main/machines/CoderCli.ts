import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import type { CoderStatus, CoderWorkspace, Host } from '../../shared/models'
import { CommandError, runCommand } from '../platform/runCommand'

const LOGGED_OUT = /not logged in|session token|401/i
const UNREACHABLE = /dial|timeout|no such host|connection refused|ECONN|network/i
/** Without the VPN a call can hang; the word "timeout" in the error makes it the VPN message. */
const CALL_TIMEOUT_MS = 60_000
const LOGIN_COPY = 'Run `coder login <your Coder URL>` in a terminal, then try again.'
const VPN_COPY = "Can't reach Coder. Are you connected to the VPN?"

const WORKSPACE_STATUSES: readonly CoderWorkspace['status'][] = ['running', 'stopped', 'starting', 'stopping', 'failed']

interface ListedWorkspace {
  owner_name?: string
  name?: string
  latest_build?: { status?: string; resources?: { agents?: { name?: string }[] | null }[] | null }
}

/** Parses `coder list -o json`. */
export function parseWorkspaces(json: string): CoderWorkspace[] {
  const listed = JSON.parse(json) as ListedWorkspace[]
  return listed.map((item) => {
    const status = WORKSPACE_STATUSES.find((known) => known === item.latest_build?.status) ?? 'other'
    const agents = (item.latest_build?.resources ?? []).flatMap((resource) =>
      (resource.agents ?? []).flatMap((agent) => (agent.name ? [agent.name] : [])),
    )
    return { workspace: `${item.owner_name}/${item.name}`, status, agents }
  })
}

/** A failed `coder` call's message as the user should read it: the VPN or login copy when it is one of those. */
export function explainCliFailure(message: string): string {
  if (LOGGED_OUT.test(message)) return LOGIN_COPY
  if (UNREACHABLE.test(message)) return `${VPN_COPY} ${message}`
  return message
}

export type Spawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess

/** The `coder` CLI: login state, workspaces, starting one, and the stdio tunnel SSH rides on. */
export class CoderCli {
  private readonly run: (args: string[]) => Promise<string>
  private listing: Promise<CoderWorkspace[]> | null = null
  private autostartFlag: Promise<boolean> | null = null

  /** `run` replaces running the binary and `spawnFn` replaces spawning it (tests). */
  constructor(
    run?: (args: string[]) => Promise<string>,
    private readonly binary = 'coder',
    private readonly spawnFn: Spawn = spawn,
  ) {
    this.run = run ?? ((args) => runCommand(this.binary, args, undefined, args[0] === 'start' ? 0 : CALL_TIMEOUT_MS))
  }

  async status(): Promise<CoderStatus> {
    try {
      const parsed = JSON.parse(await this.run(['whoami', '-o', 'json'])) as unknown
      const who = (Array.isArray(parsed) ? parsed[0] : parsed) as { url?: string; username?: string } | undefined
      return { state: 'ready', url: who?.url ?? '', username: who?.username ?? '' }
    } catch (error) {
      if (error instanceof CommandError && error.missing) return { state: 'missing' }
      const message = error instanceof Error ? error.message : String(error)
      if (LOGGED_OUT.test(message)) return { state: 'logged-out' }
      return { state: 'unreachable', message }
    }
  }

  /** Calls made while one is running share its answer: at startup every workspace asks at once. */
  workspaces(): Promise<CoderWorkspace[]> {
    this.listing ??= this.call(['list', '-o', 'json'])
      .then(parseWorkspaces)
      .finally(() => {
        this.listing = null
      })
    return this.listing
  }

  async start(workspace: string): Promise<void> {
    await this.call(['start', workspace, '--yes'])
  }

  stdioTarget(host: Host): string {
    return host.agent ? `${host.workspace}.${host.agent}` : host.workspace
  }

  /**
   * `coder ssh --stdio`, never starting a stopped workspace: Loom starts one only when the user clicks Start. The
   * env switch works on every CLI version; `--disable-autostart` is added too when this CLI's help lists it.
   */
  async openStdio(target: string): Promise<ChildProcess> {
    const flag = (await this.hasAutostartFlag()) ? ['--disable-autostart'] : []
    return this.spawnFn(this.binary, ['ssh', '--stdio', ...flag, target], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, CODER_SSH_DISABLE_AUTOSTART: 'true' },
    })
  }

  private hasAutostartFlag(): Promise<boolean> {
    this.autostartFlag ??= this.run(['ssh', '--help']).then(
      (help) => help.includes('--disable-autostart'),
      () => false,
    )
    return this.autostartFlag
  }

  private async call(args: string[]): Promise<string> {
    try {
      return await this.run(args)
    } catch (error) {
      if (!(error instanceof CommandError) || error.missing) throw error
      const message = explainCliFailure(error.message)
      if (message === error.message) throw error
      throw new CommandError(message, error.exitCode)
    }
  }
}
