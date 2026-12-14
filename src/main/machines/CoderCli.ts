import { spawn, type ChildProcess } from 'node:child_process'
import type { CoderStatus, CoderWorkspace, Host } from '../../shared/models'
import { CommandError, runCommand } from '../platform/runCommand'

const LOGGED_OUT = /not logged in|session token|401/i
const UNREACHABLE = /dial|timeout|no such host|connection refused|ECONN|network/i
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

/** The `coder` CLI: login state, workspaces, starting one, and the stdio tunnel SSH rides on. */
export class CoderCli {
  constructor(
    private readonly run: (args: string[]) => Promise<string> = (args) => runCommand('coder', args),
    private readonly binary = 'coder',
  ) {}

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

  async workspaces(): Promise<CoderWorkspace[]> {
    return parseWorkspaces(await this.call(['list', '-o', 'json']))
  }

  async start(workspace: string): Promise<void> {
    await this.call(['start', workspace, '--yes'])
  }

  stdioTarget(host: Host): string {
    return host.agent ? `${host.workspace}.${host.agent}` : host.workspace
  }

  openStdio(target: string): ChildProcess {
    return spawn(this.binary, ['ssh', '--stdio', target], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  }

  private async call(args: string[]): Promise<string> {
    try {
      return await this.run(args)
    } catch (error) {
      if (!(error instanceof CommandError) || error.missing) throw error
      if (LOGGED_OUT.test(error.message)) throw new CommandError(LOGIN_COPY, error.exitCode)
      if (UNREACHABLE.test(error.message)) throw new CommandError(`${VPN_COPY} ${error.message}`, error.exitCode)
      throw error
    }
  }
}
