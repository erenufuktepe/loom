import { posix } from 'node:path'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/models'
import { projectFolderName, SessionTitles, type SessionSdk } from '../../../src/main/agent/SessionTitles'
import type { FileInfo, Machine } from '../../../src/main/machines/Machine'

const job = (patch: Partial<Job> = {}): Job => ({
  id: 'j1',
  projectId: 'p1',
  title: 'Fix the login bug',
  titleSource: 'auto',
  kind: 'chat',
  skill: null,
  jiraKey: null,
  worktree: null,
  sessionId: '11111111-2222-3333-4444-555555555555',
  status: 'idle',
  costUsd: 0,
  turnStartedAt: null,
  lastOutcome: 'done',
  unread: false,
  model: null,
  effort: null,
  mode: 'auto',
  createdAt: 1,
  updatedAt: 1,
  ...patch,
})

const info = (patch: Partial<SDKSessionInfo>): SDKSessionInfo => ({
  sessionId: '11111111-2222-3333-4444-555555555555',
  summary: 'Fix the login bug',
  lastModified: 1,
  firstPrompt: 'Fix the login bug',
  ...patch,
})

function sdk(result: SDKSessionInfo | undefined | Error): SessionSdk & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    getSessionInfo: (...args) => {
      calls.push(args)
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
    },
    renameSession: (...args) => {
      calls.push(args)
      return Promise.resolve()
    },
  }
}

/** A workspace with a home of /home/coder and the given files; `tail -c` is the only command it runs. */
class FakeWorkspace implements Machine {
  readonly hostId = 'h1'
  readonly path = posix
  readonly files = new Map<string, string>()
  readonly reads: string[] = []
  readonly commands: string[][] = []

  exec(command: string, args: string[]): Promise<string> {
    this.commands.push([command, ...args])
    const text = this.files.get(args[2]!)
    if (command !== 'tail' || args[0] !== '-c' || text === undefined) return Promise.reject(new Error('exit 1'))
    return Promise.resolve(text.slice(-Number(args[1])))
  }

  readFile(file: string): Promise<Buffer> {
    this.reads.push(file)
    const text = this.files.get(file)
    return text === undefined ? Promise.reject(new Error('ENOENT')) : Promise.resolve(Buffer.from(text))
  }

  writeFile(): Promise<void> {
    return Promise.reject(new Error('read only'))
  }

  stat(file: string): Promise<FileInfo | null> {
    const text = this.files.get(file)
    return Promise.resolve(text === undefined ? null : { size: Buffer.byteLength(text), mtimeMs: 1, isDirectory: false })
  }

  readdir(): Promise<never[]> {
    return Promise.resolve([])
  }

  homeDir(): Promise<string> {
    return Promise.resolve('/home/coder')
  }
}

const transcriptPath = '/home/coder/.claude/projects/-home-coder-app/11111111-2222-3333-4444-555555555555.jsonl'
const lines = (...entries: unknown[]) => entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n'
const user = { type: 'user', message: { role: 'user', content: 'Fix the login bug' }, uuid: 'u1', parentUuid: null }

describe('SessionTitles on this computer', () => {
  const local = { cwd: 'C:\\work\\app', machine: null }

  it("reads Claude Code's title for the session in the job's folder", async () => {
    const fake = sdk(info({ summary: 'Login redirect fix', customTitle: 'Login redirect fix' }))
    await expect(new SessionTitles(fake).read(job(), local)).resolves.toEqual({ title: 'Login redirect fix', source: 'ai' })
    expect(fake.calls).toEqual([['11111111-2222-3333-4444-555555555555', { dir: 'C:\\work\\app' }]])
  })

  it('finds nothing when Claude Code has no title of its own, only the first or last prompt', async () => {
    const titles = (result: SDKSessionInfo | undefined) => new SessionTitles(sdk(result)).read(job(), local)
    await expect(titles(info({}))).resolves.toBeNull()
    await expect(titles(info({ summary: 'And the logout one too' }))).resolves.toBeNull()
    await expect(titles(info({ customTitle: 'Fix the login bug' }))).resolves.toBeNull()
    await expect(titles(info({ customTitle: '   ' }))).resolves.toBeNull()
    await expect(titles(undefined)).resolves.toBeNull()
  })

  it('finds nothing for a job without a session, or when the read fails', async () => {
    const fake = sdk(new Error('EACCES'))
    await expect(new SessionTitles(fake).read(job(), local)).resolves.toBeNull()
    await expect(new SessionTitles(fake).read(job({ sessionId: null }), local)).resolves.toBeNull()
    expect(fake.calls).toHaveLength(1)
  })

  it("passes a rename to Claude Code in the session's folder", async () => {
    const fake = sdk(undefined)
    await new SessionTitles(fake).rename('s-1', 'Release notes', 'C:\\work\\app')
    expect(fake.calls).toEqual([['s-1', 'Release notes', { dir: 'C:\\work\\app' }]])
  })
})

describe('SessionTitles on a workspace', () => {
  const read = (workspace: FakeWorkspace, patch: Partial<Job> = {}) =>
    new SessionTitles(sdk(new Error('not used for a workspace'))).read(job(patch), { cwd: '/home/coder/app', machine: workspace })

  it("reads the last AI title from the session's transcript in Claude Code's folder for the project", async () => {
    const workspace = new FakeWorkspace()
    workspace.files.set(
      transcriptPath,
      lines(user, { type: 'ai-title', aiTitle: 'Login fix', sessionId: 's' }, { type: 'ai-title', aiTitle: 'Login redirect fix' }),
    )
    await expect(read(workspace)).resolves.toEqual({ title: 'Login redirect fix', source: 'ai' })
    expect(workspace.reads).toEqual([transcriptPath])
  })

  it('prefers a title the user set with /rename, as a user title', async () => {
    const workspace = new FakeWorkspace()
    workspace.files.set(
      transcriptPath,
      lines({ type: 'custom-title', customTitle: 'Auth work' }, user, { type: 'ai-title', aiTitle: 'Login redirect fix' }),
    )
    await expect(read(workspace)).resolves.toEqual({ title: 'Auth work', source: 'user' })
  })

  it('finds nothing when the transcript is missing, unreadable, or has no title', async () => {
    const workspace = new FakeWorkspace()
    await expect(read(workspace)).resolves.toBeNull()
    workspace.files.set(transcriptPath, lines(user, { type: 'ai-title', aiTitle: '' }) + '{not json\n')
    await expect(read(workspace)).resolves.toBeNull()
    workspace.readFile = () => Promise.reject(new Error('Permission denied'))
    await expect(read(workspace)).resolves.toBeNull()
    await expect(read(workspace, { sessionId: null })).resolves.toBeNull()
  })

  it("reads only the end of a large transcript, where Claude Code's latest titles are", async () => {
    const workspace = new FakeWorkspace()
    const filler = lines(...Array.from({ length: 6000 }, (_, i) => ({ ...user, uuid: `u${i}`, pad: 'x'.repeat(900) })))
    workspace.files.set(transcriptPath, lines({ type: 'ai-title', aiTitle: 'Old' }) + filler + lines({ type: 'ai-title', aiTitle: 'New' }))
    await expect(read(workspace)).resolves.toEqual({ title: 'New', source: 'ai' })
    expect(workspace.reads).toEqual([])
    expect(workspace.commands).toEqual([['tail', '-c', String(1024 * 1024), transcriptPath]])
  })

  it("names the project folder as Claude Code does, shortening long paths with Claude Code's hash", () => {
    expect(projectFolderName('/home/coder/my app.v2')).toBe('-home-coder-my-app-v2')
    const long = projectFolderName(`/home/coder/${'nested/'.repeat(30)}app`)
    expect(long).toMatch(/^-home-coder-nested-/)
    expect(long).toHaveLength(200 + '-p0x5xm'.length)
    expect(long.endsWith('-p0x5xm')).toBe(true)
  })
})
