import { EventEmitter } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import type { SDKMessage, SDKUserMessage, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import type { CoderStatus, CoderWorkspace, Job } from '@shared/models'
import type { SessionTitle, TitleContext } from '../../src/main/agent/SessionTitles'
import type { LoomDatabase } from '../../src/main/db/LoomDatabase'
import { CoderCli } from '../../src/main/machines/CoderCli'
import { HostStore } from '../../src/main/machines/HostStore'
import { LocalMachine } from '../../src/main/machines/LocalMachine'
import type { FileInfo, MachineSpawnOptions } from '../../src/main/machines/Machine'
import { MachineRegistry, type MachineRegistryDeps, type MachineTools } from '../../src/main/machines/MachineRegistry'
import type { FakeQueryCall } from '.'

export const machine = new LocalMachine()

/** A Coder CLI with one made-up workspace, `alice/dev`. */
export class TestCli extends CoderCli {
  workspaceStatus: CoderWorkspace['status'] = 'running'
  listCalls = 0

  constructor() {
    super(() => Promise.reject(new Error('no real CLI in tests')))
  }

  override status(): Promise<CoderStatus> {
    return Promise.resolve({ state: 'ready', url: 'https://coder.example.invalid', username: 'alice' })
  }

  override workspaces(): Promise<CoderWorkspace[]> {
    this.listCalls++
    return Promise.resolve([{ workspace: 'alice/dev', status: this.workspaceStatus, agents: ['main'] }])
  }
}

/** The machine registry, host store and Coder CLI LoomServices runs on, with `local` as this computer's tools. */
export function machinesFor(database: LoomDatabase, local: MachineTools, deps: Partial<MachineRegistryDeps> = {}) {
  const hosts = new HostStore(database)
  const coder = new TestCli()
  const machines = new MachineRegistry({ hosts, cli: coder, local, emit: () => {}, ...deps })
  return { hosts, coder, machines }
}

/**
 * A local folder standing in for a workspace: its own home, and a clock 7 s off this computer's. A workspace is Linux,
 * so its shell commands are played here: Windows has no mkdir or rm to run, and Git's mkdir can't set a mode there.
 */
export class StandInMachine extends LocalMachine {
  constructor(private readonly home: string) {
    super()
  }

  override homeDir(): Promise<string> {
    return Promise.resolve(this.home)
  }

  override async stat(file: string): Promise<FileInfo | null> {
    const info = await super.stat(file)
    return info && { ...info, mtimeMs: info.mtimeMs + 7000 }
  }

  /** Claude Code, as the workspace's login shell would find it. */
  readonly claudeChecks: string[] = []
  readonly spawned: { command: string; args: string[]; options: MachineSpawnOptions }[] = []

  override exec(command: string, args: string[], cwd?: string): Promise<string> {
    if (command === 'bash' && args[1] === 'command -v claude') {
      this.claudeChecks.push(command)
      return Promise.resolve('/opt/claude/bin/claude\n')
    }
    if (command === 'bash' && args[1] === '"$0" --version' && args[2] === '/opt/claude/bin/claude') {
      return Promise.resolve('2.1.340 (Claude Code)\n')
    }
    if (command === 'bash' && args[0] === '-c' && args[1]?.includes('.loom/run')) return Promise.resolve('')
    if (command === 'mkdir') return mkdir(args.at(-1)!, { recursive: true }).then(() => '')
    if (command === 'rm') return rm(args.at(-1)!, { recursive: true, force: true }).then(() => '')
    return super.exec(command, args, cwd)
  }

  override spawn(command: string, args: string[], options: MachineSpawnOptions): SpawnedProcess {
    this.spawned.push({ command, args, options })
    return new EventEmitter() as unknown as SpawnedProcess
  }
}

/** Claude Code's session titles, scripted: `next` answers each read; reads and renames are recorded. */
export class FakeTitles {
  next: () => Promise<SessionTitle | null> = () => Promise.resolve(null)
  readonly reads: { job: Job; context: TitleContext }[] = []
  readonly renames: [string, string, string][] = []

  read(job: Job, context: TitleContext): Promise<SessionTitle | null> {
    this.reads.push({ job, context })
    return this.next()
  }

  rename(sessionId: string, title: string, cwd: string): Promise<void> {
    this.renames.push([sessionId, title, cwd])
    return Promise.reject(new Error('Session not found'))
  }
}

/** One turn: the session starts as s-1 and ends. */
export const oneTurn = [
  { type: 'system', subtype: 'init', session_id: 's-1' },
  { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, duration_ms: 1 },
] as SDKMessage[]

/** The first message a session was sent. */
export async function firstMessage(call: FakeQueryCall): Promise<SDKUserMessage> {
  for await (const message of call.prompt as AsyncIterable<SDKUserMessage>) return message
  throw new Error('No message was sent')
}

/** Lets everything already resolved run. */
export const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
