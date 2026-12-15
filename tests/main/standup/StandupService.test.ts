import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Host, StandupActivity } from '@shared/models'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import type { DirEntry, FileInfo, Machine } from '../../../src/main/machines/Machine'
import type { MachineTools } from '../../../src/main/machines/MachineRegistry'
import { WorkspaceStoppedError } from '../../../src/main/machines/MachineRegistry'
import { StandupService } from '../../../src/main/standup/StandupService'

const NOW = new Date('2026-12-14T09:00').getTime()
const IN_WINDOW = new Date('2026-12-11T10:00')
const BEFORE = new Date('2026-12-10T10:00')

function transcript(prompt: string, at: Date): string {
  return JSON.stringify({ type: 'user', timestamp: at.toISOString(), cwd: '/work/app', message: { content: prompt } })
}

/** This computer, with its files in a map. */
class FakeMachine implements Machine {
  readonly hostId = null
  readonly path = path.posix
  constructor(private readonly files: Record<string, { text: string; mtime: Date }>) {}

  exec(command: string): Promise<string> {
    return Promise.reject(new Error(`unexpected ${command}`))
  }
  readFile(file: string): Promise<Buffer> {
    const info = this.files[file]
    return info ? Promise.resolve(Buffer.from(info.text)) : Promise.reject(new Error(`ENOENT ${file}`))
  }
  writeFile(): Promise<void> {
    return Promise.reject(new Error('read only'))
  }
  stat(file: string): Promise<FileInfo | null> {
    const info = this.files[file]
    return Promise.resolve(info ? { size: info.text.length, mtimeMs: info.mtime.getTime(), isDirectory: false } : null)
  }
  readdir(dir: string): Promise<DirEntry[]> {
    const names = new Map<string, DirEntry['kind']>()
    for (const file of Object.keys(this.files)) {
      if (!file.startsWith(`${dir}/`)) continue
      const [first, ...rest] = file.slice(dir.length + 1).split('/')
      names.set(first!, rest.length ? 'dir' : 'file')
    }
    if (names.size === 0) return Promise.reject(new Error(`ENOENT ${dir}`))
    return Promise.resolve([...names].map(([name, kind]) => ({ name, kind })))
  }
  homeDir(): Promise<string> {
    return Promise.resolve('/home/me')
  }
}

/** A workspace played by a real folder and the real shell: its home is a temp folder. */
class ShellWorkspace extends LocalMachine {
  override readonly hostId = 'h1' as unknown as null
  readonly commands: string[] = []
  constructor(private readonly home: string) {
    super()
  }
  override homeDir(): Promise<string> {
    return Promise.resolve(this.home)
  }
  override exec(command: string, args: string[], cwd?: string): Promise<string> {
    this.commands.push(command)
    return super.exec(command, args, cwd)
  }
  override readFile(file: string): Promise<Buffer> {
    this.commands.push(`readFile ${file}`)
    return super.readFile(file)
  }
}

const P = '/home/me/.claude/projects'
const host = (id: string, label: string): Host => ({ id, kind: 'coder', workspace: `me/${label}`, agent: null, label })
const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

/** A temp home with transcripts at `<home>/.claude/projects/<relative>`, each with its mtime. */
function workspaceHome(files: Record<string, { text: string; mtime: Date }>): string {
  const home = mkdtempSync(path.join(tmpdir(), 'loom-standup-'))
  homes.push(home)
  for (const [relative, { text, mtime }] of Object.entries(files)) {
    const file = path.join(home, '.claude', 'projects', relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
    utimesSync(file, mtime, mtime)
  }
  return home
}

function setup(options: {
  local?: Machine
  remotes?: Record<string, Machine | Error | Promise<never>>
  github?: { pullRequests: StandupActivity['pullRequests']; note: string | null }
  now?: () => number
  skipFolders?: string[]
}) {
  const local = options.local ?? new FakeMachine({})
  const remotes = options.remotes ?? {}
  return new StandupService({
    machines: {
      tools: (hostId: string | null) => {
        if (hostId === null) return Promise.resolve({ machine: local } as unknown as MachineTools)
        const remote = remotes[hostId]!
        if (remote instanceof Promise) return remote
        if (remote instanceof Error) return Promise.reject(remote)
        return Promise.resolve({ machine: remote } as unknown as MachineTools)
      },
    },
    hosts: { list: () => Object.keys(remotes).map((id) => host(id, `ws-${id}`)) },
    github: { activity: () => Promise.resolve(options.github ?? { pullRequests: [], note: null }) },
    now: options.now ?? (() => NOW),
    skipFolders: options.skipFolders,
  })
}

/** Workspace tests run the real shell script; the window is relative to the real clock there. */
const realNow = () => Date.now()
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000)

describe('StandupService', () => {
  it('reads sessions on this computer and on running workspaces', async () => {
    const local = new FakeMachine({ [`${P}/-work-app/a.jsonl`]: { text: transcript('local work', IN_WINDOW), mtime: IN_WINDOW } })
    const now = NOW
    const home = workspaceHome({ '-work-api/b.jsonl': { text: transcript('remote work', IN_WINDOW), mtime: new Date() } })
    const service = setup({ local, remotes: { h1: new ShellWorkspace(home) }, now: () => now })
    const activity = await service.activity()
    expect(activity.since).toBe(new Date('2026-12-11T00:00').getTime())
    expect(activity.sessions.map((s) => [s.sessionId, s.hostId, s.hostLabel, s.prompts[0]])).toEqual([
      ['a', null, null, 'local work'],
      ['b', 'h1', 'ws-h1', 'remote work'],
    ])
    expect(activity.skipped).toEqual([])
  })

  it('reads a workspace with one command and leaves tool output behind', async () => {
    const at = hoursAgo(1)
    const toolResult = JSON.stringify({
      type: 'user',
      timestamp: at.toISOString(),
      message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(5_000_000) }] },
    })
    const home = workspaceHome({
      '-x/big.jsonl': {
        text: [JSON.stringify({ type: 'ai-title', aiTitle: 'Big job' }), transcript('do it', at), toolResult].join('\n'),
        mtime: at,
      },
      '-x/old.jsonl': { text: transcript('old', hoursAgo(24 * 30)), mtime: hoursAgo(24 * 30) },
      '-x/big/subagents/agent.jsonl': { text: transcript('sub', at), mtime: at },
    })
    const workspace = new ShellWorkspace(home)
    const activity = await setup({ remotes: { h1: workspace }, now: realNow }).activity()
    expect(activity.sessions.map((s) => [s.sessionId, s.title, s.prompts])).toEqual([['big', 'Big job', ['do it']]])
    expect(workspace.commands).toEqual(['sh'])
  })

  it('finds nothing on a workspace without a projects folder', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'loom-standup-'))
    homes.push(home)
    const activity = await setup({ remotes: { h1: new ShellWorkspace(home) }, now: realNow }).activity()
    expect(activity.sessions).toEqual([])
    expect(activity.skipped).toEqual([])
  })

  it('skips a stopped workspace without failing the rest', async () => {
    const local = new FakeMachine({ [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const service = setup({ local, remotes: { h1: new WorkspaceStoppedError('h1', 'me/ws-h1'), h2: new Error('ssh failed') } })
    const activity = await service.activity()
    expect(activity.sessions).toHaveLength(1)
    expect(activity.skipped).toEqual([
      { label: 'ws-h1', reason: 'stopped, not checked' },
      { label: 'ws-h2', reason: 'ssh failed' },
    ])
  })

  it('ignores local transcripts older than the window and subagent folders', async () => {
    const local = new FakeMachine({
      [`${P}/-x/old.jsonl`]: { text: transcript('old', BEFORE), mtime: BEFORE },
      [`${P}/-x/new/subagents/agent.jsonl`]: { text: transcript('sub', IN_WINDOW), mtime: IN_WINDOW },
    })
    expect((await setup({ local }).activity()).sessions).toEqual([])
  })

  it('has no sessions when there is no projects folder here', async () => {
    const activity = await setup({}).activity()
    expect(activity.sessions).toEqual([])
    expect(activity.skipped).toEqual([])
  })

  it("leaves out the standup's own sessions", async () => {
    const own = JSON.stringify({ type: 'user', timestamp: IN_WINDOW.toISOString(), cwd: '/data/standup', message: { content: '/scrum:daily draft' } })
    const local = new FakeMachine({
      [`${P}/-x/a.jsonl`]: { text: transcript('real work', IN_WINDOW), mtime: IN_WINDOW },
      [`${P}/-data-standup/b.jsonl`]: { text: own, mtime: IN_WINDOW },
    })
    const activity = await setup({ local, skipFolders: ['/data/standup'] }).activity()
    expect(activity.sessions.map((s) => s.prompts[0])).toEqual(['real work'])
  })

  it('keeps the session list when gh fails', async () => {
    const local = new FakeMachine({ [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const activity = await setup({ local, github: { pullRequests: [], note: 'Run "gh auth login"' } }).activity()
    expect(activity.githubNote).toBe('Run "gh auth login"')
    expect(activity.sessions).toHaveLength(1)
  })

  it('skips one unreadable transcript and keeps the rest', async () => {
    const local = new FakeMachine({
      [`${P}/-x/a.jsonl`]: { text: transcript('good', IN_WINDOW), mtime: IN_WINDOW },
      [`${P}/-x/gone.jsonl`]: { text: transcript('gone', IN_WINDOW), mtime: IN_WINDOW },
    })
    const read = local.readFile.bind(local)
    local.readFile = (file: string) => (file.endsWith('gone.jsonl') ? Promise.reject(new Error('ENOENT')) : read(file))
    const activity = await setup({ local }).activity()
    expect(activity.sessions.map((s) => s.prompts[0])).toEqual(['good'])
    expect(activity.skipped).toEqual([])
  })

  it('skips a workspace that does not answer in time', async () => {
    vi.useFakeTimers({ now: NOW })
    try {
      const pending = setup({ remotes: { h1: new Promise<never>(() => {}) } }).activity()
      await vi.advanceTimersByTimeAsync(60_000)
      expect((await pending).skipped).toEqual([{ label: 'ws-h1', reason: "didn't answer in 60 s" }])
    } finally {
      vi.useRealTimers()
    }
  })
})
