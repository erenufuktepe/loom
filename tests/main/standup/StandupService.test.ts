import path from 'node:path'
import type { Host, StandupActivity } from '@shared/models'
import { DEFAULT_STANDUP_STYLE } from '@shared/standup'
import { describe, expect, it, vi } from 'vitest'
import type { DirEntry, FileInfo, Machine } from '../../../src/main/machines/Machine'
import type { MachineTools } from '../../../src/main/machines/MachineRegistry'
import { WorkspaceStoppedError } from '../../../src/main/machines/MachineRegistry'
import { SettingsStore } from '../../../src/main/settings/SettingsStore'
import { StandupService } from '../../../src/main/standup/StandupService'
import type { StandupInput } from '../../../src/main/standup/StandupWriter'
import { memoryDatabase } from '../../fixtures'

const NOW = new Date('2026-12-14T09:00').getTime()
const IN_WINDOW = new Date('2026-12-11T10:00')
const BEFORE = new Date('2026-12-10T10:00')

function transcript(prompt: string, at: Date): string {
  return JSON.stringify({ type: 'user', timestamp: at.toISOString(), cwd: '/work/app', message: { content: prompt } })
}

/** A machine whose files live in a map; `find` and `tail` are answered from it. */
class FakeMachine implements Machine {
  readonly path = path.posix
  readonly calls: string[][] = []
  readonly reads: string[] = []
  constructor(
    readonly hostId: string | null,
    private readonly files: Record<string, { text: string; mtime: Date; size?: number }>,
  ) {}

  exec(command: string, args: string[]): Promise<string> {
    this.calls.push([command, ...args])
    if (command === 'tail') return Promise.resolve(this.files[args[args.length - 1]!]!.text)
    if (command !== 'find') return Promise.reject(new Error(`unexpected ${command}`))
    const [dir] = args
    const minutes = Number(args[args.indexOf('-mmin') + 1]!.slice(1))
    const cutoff = NOW - minutes * 60_000
    return Promise.resolve(
      Object.entries(this.files)
        .filter(([file]) => file.startsWith(`${dir}/`) && file.slice(dir!.length + 1).split('/').length === 2)
        .filter(([, info]) => info.mtime.getTime() >= cutoff)
        .map(([file]) => file)
        .join('\n'),
    )
  }
  readFile(file: string): Promise<Buffer> {
    this.reads.push(file)
    return Promise.resolve(Buffer.from(this.files[file]!.text))
  }
  writeFile(): Promise<void> {
    return Promise.reject(new Error('read only'))
  }
  stat(file: string): Promise<FileInfo | null> {
    const info = this.files[file]
    if (info) return Promise.resolve({ size: info.size ?? info.text.length, mtimeMs: info.mtime.getTime(), isDirectory: false })
    const isDir = Object.keys(this.files).some((name) => name.startsWith(`${file}/`))
    return Promise.resolve(isDir ? { size: 0, mtimeMs: 0, isDirectory: true } : null)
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

const P = '/home/me/.claude/projects'
const host = (id: string, label: string): Host => ({ id, kind: 'coder', workspace: `me/${label}`, agent: null, label })

function setup(options: {
  local?: FakeMachine
  remotes?: Record<string, FakeMachine | Error | Promise<never>>
  now?: () => number
  github?: { pullRequests: StandupActivity['pullRequests']; note: string | null }
}) {
  const local = options.local ?? new FakeMachine(null, {})
  const remotes = options.remotes ?? {}
  const writes: StandupInput[] = []
  let gathers = 0
  const service = new StandupService({
    machines: {
      tools: (hostId: string | null) => {
        if (hostId === null) {
          gathers++
          return Promise.resolve({ machine: local } as unknown as MachineTools)
        }
        const remote = remotes[hostId]!
        if (remote instanceof Promise) return remote
        return remote instanceof Error
          ? Promise.reject(remote)
          : Promise.resolve({ machine: remote } as unknown as MachineTools)
      },
    },
    hosts: { list: () => Object.keys(remotes).map((id) => host(id, `ws-${id}`)) },
    github: { activity: () => Promise.resolve(options.github ?? { pullRequests: [], note: null }) },
    writer: {
      write: (input: StandupInput) => {
        writes.push(input)
        return Promise.resolve({ ok: true as const, text: 'draft' })
      },
    },
    settings: new SettingsStore(memoryDatabase()),
    now: options.now ?? (() => NOW),
  })
  return { service, writes, gathers: () => gathers }
}

describe('StandupService', () => {
  it('reads sessions on this computer and on running workspaces', async () => {
    const local = new FakeMachine(null, { [`${P}/-work-app/a.jsonl`]: { text: transcript('local work', IN_WINDOW), mtime: IN_WINDOW } })
    const remote = new FakeMachine('h1', {
      [`${P}/-work-api/b.jsonl`]: { text: transcript('remote work', IN_WINDOW), mtime: new Date('2026-12-12T10:00') },
    })
    const { service } = setup({ local, remotes: { h1: remote } })
    const activity = await service.activity()
    expect(activity.since).toBe(new Date('2026-12-11T00:00').getTime())
    expect(activity.sessions.map((s) => [s.sessionId, s.hostId, s.hostLabel, s.prompts[0]])).toEqual([
      ['a', null, null, 'local work'],
      ['b', 'h1', 'ws-h1', 'remote work'],
    ])
    expect(activity.skipped).toEqual([])
  })

  it('skips a stopped workspace without failing the rest', async () => {
    const local = new FakeMachine(null, { [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const { service } = setup({
      local,
      remotes: { h1: new WorkspaceStoppedError('h1', 'me/ws-h1'), h2: new Error('ssh failed') },
    })
    const activity = await service.activity()
    expect(activity.sessions).toHaveLength(1)
    expect(activity.skipped).toEqual([
      { label: 'ws-h1', reason: 'stopped, not checked' },
      { label: 'ws-h2', reason: 'ssh failed' },
    ])
  })

  it('ignores transcripts older than the window and subagent folders', async () => {
    const files = {
      [`${P}/-x/old.jsonl`]: { text: transcript('old', BEFORE), mtime: BEFORE },
      [`${P}/-x/new/subagents/agent.jsonl`]: { text: transcript('sub', IN_WINDOW), mtime: IN_WINDOW },
    }
    const { service } = setup({ local: new FakeMachine(null, files), remotes: { h1: new FakeMachine('h1', files) } })
    expect((await service.activity()).sessions).toEqual([])
  })

  it('has no sessions when there is no projects folder', async () => {
    const { service } = setup({ local: new FakeMachine(null, {}) })
    const activity = await service.activity()
    expect(activity.sessions).toEqual([])
    expect(activity.skipped).toEqual([])
  })

  it('reads only the end of a large workspace transcript', async () => {
    const file = `${P}/-x/big.jsonl`
    const remote = new FakeMachine('h1', { [file]: { text: transcript('big', IN_WINDOW), mtime: IN_WINDOW, size: 5_000_000 } })
    const { service } = setup({ remotes: { h1: remote } })
    expect((await service.activity()).sessions).toHaveLength(1)
    expect(remote.calls).toContainEqual(['tail', '-c', '2097152', file])
    expect(remote.reads).toEqual([])
  })

  it('keeps the session list when gh fails', async () => {
    const local = new FakeMachine(null, { [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const { service } = setup({ local, github: { pullRequests: [], note: 'Run "gh auth login"' } })
    const activity = await service.activity()
    expect(activity.githubNote).toBe('Run "gh auth login"')
    expect(activity.sessions).toHaveLength(1)
  })

  it('skips one unreadable transcript and keeps the rest', async () => {
    const local = new FakeMachine(null, {
      [`${P}/-x/a.jsonl`]: { text: transcript('good', IN_WINDOW), mtime: IN_WINDOW },
      [`${P}/-x/gone.jsonl`]: { text: transcript('gone', IN_WINDOW), mtime: IN_WINDOW },
    })
    const read = local.readFile.bind(local)
    local.readFile = (file: string) => (file.endsWith('gone.jsonl') ? Promise.reject(new Error('ENOENT')) : read(file))
    const { service } = setup({ local })
    const activity = await service.activity()
    expect(activity.sessions.map((s) => s.prompts[0])).toEqual(['good'])
    expect(activity.skipped).toEqual([])
  })

  it('skips a workspace that does not answer in time', async () => {
    vi.useFakeTimers({ now: NOW })
    try {
      const { service } = setup({ remotes: { h1: new Promise<never>(() => {}) } })
      const pending = service.activity()
      await vi.advanceTimersByTimeAsync(20_000)
      expect((await pending).skipped).toEqual([{ label: 'ws-h1', reason: "didn't answer in 20 s" }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('gathers again when writing from an old activity', async () => {
    let now = NOW
    const local = new FakeMachine(null, { [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const { service, gathers } = setup({ local, now: () => now })
    await service.activity()
    now += 6 * 60_000
    await service.write([])
    expect(gathers()).toBe(2)
  })

  it('stores and clears the style', () => {
    const { service } = setup({})
    expect(service.style()).toBe(DEFAULT_STANDUP_STYLE)
    service.setStyle('my style')
    expect(service.style()).toBe('my style')
    service.setStyle('  ')
    expect(service.style()).toBe(DEFAULT_STANDUP_STYLE)
  })

  it('writes from the cached activity', async () => {
    const local = new FakeMachine(null, { [`${P}/-x/a.jsonl`]: { text: transcript('hi', IN_WINDOW), mtime: IN_WINDOW } })
    const { service, writes, gathers } = setup({ local })
    const activity = await service.activity()
    await expect(service.write(['ABC-1: Fix it'])).resolves.toEqual({ ok: true, text: 'draft' })
    expect(gathers()).toBe(1)
    expect(writes[0]).toMatchObject({ activity, inProgress: ['ABC-1: Fix it'], style: DEFAULT_STANDUP_STYLE })
  })
})
