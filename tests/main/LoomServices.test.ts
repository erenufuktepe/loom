import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { MAX_FILE_BYTES } from '@shared/attachments'
import type { CoderStatus, CoderWorkspace, Host, Job } from '@shared/models'
import { LoomServices } from '../../src/main/LoomServices'
import type { SessionTitle, TitleContext } from '../../src/main/agent/SessionTitles'
import type { LoomDatabase } from '../../src/main/db/LoomDatabase'
import { WorktreeManager } from '../../src/main/git/WorktreeManager'
import { CoderCli } from '../../src/main/machines/CoderCli'
import { HostStore } from '../../src/main/machines/HostStore'
import { LocalMachine } from '../../src/main/machines/LocalMachine'
import type { FileInfo, MachineSpawnOptions } from '../../src/main/machines/Machine'
import {
  MachineRegistry,
  machineTools,
  type MachineRegistryDeps,
  type MachineTools,
} from '../../src/main/machines/MachineRegistry'
import { CommandError } from '../../src/main/platform/runCommand'
import { RepoScanner } from '../../src/main/projects/RepoScanner'
import type { SftpLike, SshSession } from '../../src/main/machines/SshSession'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo, type FakeQueryCall } from '../fixtures'

const machine = new LocalMachine()

/** A Coder CLI with one made-up workspace, `alice/dev`. */
class TestCli extends CoderCli {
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
function machinesFor(database: LoomDatabase, local: MachineTools, deps: Partial<MachineRegistryDeps> = {}) {
  const hosts = new HostStore(database)
  const coder = new TestCli()
  const machines = new MachineRegistry({ hosts, cli: coder, local, emit: () => {}, ...deps })
  return { hosts, coder, machines }
}

/** A local folder standing in for a workspace: its own home, and a clock 7 s off this computer's. */
class StandInMachine extends LocalMachine {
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
    return super.exec(command, args, cwd)
  }

  override spawn(command: string, args: string[], options: MachineSpawnOptions): SpawnedProcess {
    this.spawned.push({ command, args, options })
    return new EventEmitter() as unknown as SpawnedProcess
  }
}

/** Claude Code's session titles, scripted: `next` answers each read; reads and renames are recorded. */
class FakeTitles {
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
const oneTurn = [
  { type: 'system', subtype: 'init', session_id: 's-1' },
  { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, duration_ms: 1 },
] as SDKMessage[]

/** The first message a session was sent. */
async function firstMessage(call: FakeQueryCall): Promise<SDKUserMessage> {
  for await (const message of call.prompt as AsyncIterable<SDKUserMessage>) return message
  throw new Error('No message was sent')
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('LoomServices outside sessions', () => {
  it("lists a repo's outside sessions and brings one in, titled from Claude Code or else its first prompt", async () => {
    const database = memoryDatabase()
    const asked: string[] = []
    const services = new LoomServices({
      database,
      queryFn: fakeQuery().queryFn,
      host: new FakeHost(),
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      externalSessions: {
        list: (project) => {
          asked.push(project.path)
          return Promise.resolve([])
        },
        transcript: () => Promise.resolve([{ kind: 'user', text: 'Fix the login test' }]),
      },
      ...machinesFor(database, machineTools(machine, tmpdir())),
    })
    const project = services.projects.add('/work/app')
    const handlers = services.handlers()
    await handlers['sessions.list'](project.id)
    expect(asked).toEqual(['/work/app'])
    const row = { sessionId: 's1', title: null, firstPrompt: 'Fix the login test\nand more', branch: null, lastActiveAt: 1 }
    const job = await handlers['sessions.import'](project.id, row)
    expect(job).toMatchObject({ sessionId: 's1', title: 'Fix the login test', titleSource: 'auto', projectId: project.id })
    const titled = await handlers['sessions.import'](project.id, { ...row, sessionId: 's2', title: 'Login tests' })
    expect(titled).toMatchObject({ title: 'Login tests', titleSource: 'ai' })
    expect(services.jobs.transcript(job.id)).toHaveLength(1)
    services.shutdown()
  })
})

describe('LoomServices standup', () => {
  it('runs the standup in a hidden project on its own folder, made once', async () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'loom-')), 'standup')
    const database = memoryDatabase()
    const services = new LoomServices({
      database,
      queryFn: fakeQuery().queryFn,
      host: new FakeHost(),
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      standupFolder: folder,
      ...machinesFor(database, machineTools(machine, tmpdir())),
    })
    const handlers = services.handlers()
    const id = await handlers['standup.project']()
    expect(statSync(folder).isDirectory()).toBe(true)
    expect(services.projects.get(id)).toMatchObject({ path: folder, hostId: null })
    expect(services.projects.list()).toEqual([])
    await expect(handlers['standup.project']()).resolves.toBe(id)
    services.shutdown()
    rmSync(dirname(folder), { recursive: true, force: true })
  })
})

describe('LoomServices general chat', () => {
  it("runs in Loom's own folder, or a linked folder's top, with Loom's tools; other jobs get none", async () => {
    const base = mkdtempSync(join(tmpdir(), 'loom-'))
    const folder = join(base, 'general')
    const database = memoryDatabase()
    const host = new FakeHost()
    const { queryFn, calls } = fakeQuery()
    const services = new LoomServices({
      database,
      queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      generalFolder: folder,
      ...machinesFor(database, machineTools(machine, tmpdir())),
    })
    const handlers = services.handlers()
    const id = await handlers['general.project'](null)
    expect(statSync(folder).isDirectory()).toBe(true)
    expect(services.projects.get(id)).toMatchObject({ path: folder, hostId: null })
    expect(host.events.at(-1)).toMatchObject({ type: 'projects', lists: { projects: [], general: [{ id }] } })

    const root = services.projects.addRoot(base)
    const rootProject = await handlers['general.project'](root.id)
    expect(services.projects.get(rootProject)).toMatchObject({ path: base, name: `General · ${basename(base)}` })
    await expect(handlers['general.project']('gone')).rejects.toThrow('no longer linked')

    await handlers['jobs.create']({ projectId: id, kind: 'chat', prompt: 'Which repo has the cart code?' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.options).toMatchObject({ cwd: folder, mcpServers: { loom: expect.anything() } })
    expect(calls[0]?.options?.allowedTools).toContain('mcp__loom__start_job')

    const repo = services.projects.add(base + '-repo')
    await handlers['jobs.create']({ projectId: repo.id, kind: 'chat', prompt: 'Hi' })
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]?.options?.mcpServers).toBeUndefined()
    services.shutdown()
    rmSync(base, { recursive: true, force: true })
  })
})

describe('LoomServices job titles', () => {
  let repo: ReturnType<typeof tempRepo>
  let host: FakeHost
  let titles: FakeTitles
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>

  beforeEach(async () => {
    repo = tempRepo()
    host = new FakeHost()
    host.folder = repo.path
    titles = new FakeTitles()
    const database = memoryDatabase()
    services = new LoomServices({
      database,
      queryFn: fakeQuery({ messages: oneTurn }).queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      titles,
      ...machinesFor(database, machineTools(machine, tmpdir())),
    })
    handlers = services.handlers()
    await handlers['projects.add']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
  })

  const projectId = () => services.projects.list()[0]!.id
  const chat = (input: { title?: string; jiraKey?: string } = {}) =>
    handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Fix the login bug', ...input })
  const jobEvents = (jobId: string) =>
    host.events.flatMap((event) => (event.type === 'job' && event.job.id === jobId ? [event.job] : []))

  it("takes Claude Code's title for the session when a turn ends, and tells the window", async () => {
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    const job = await chat()
    await settle()
    expect(titles.reads).toHaveLength(1)
    expect(titles.reads[0]!.job).toMatchObject({ id: job.id, sessionId: 's-1' })
    expect(titles.reads[0]!.context).toEqual({ cwd: repo.path, machine: null })
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
    expect(jobEvents(job.id).at(-1)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
  })

  it('takes a title the user set in Claude Code as a user title', async () => {
    titles.next = () => Promise.resolve({ title: 'Auth work', source: 'user' })
    const job = await chat()
    await settle()
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Auth work', titleSource: 'user' })
  })

  it('leaves the title alone when Claude Code has none, or the same one', async () => {
    const job = await chat()
    await settle()
    expect(titles.reads).toHaveLength(1)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Fix the login bug', titleSource: 'auto' })
    services.jobs.update(job.id, { title: 'Login redirect fix', titleSource: 'ai' })
    const updates = vi.spyOn(services.jobs, 'update')
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    await handlers['jobs.send'](job.id, 'Again')
    await settle()
    expect(titles.reads).toHaveLength(2)
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
    expect(updates.mock.calls.filter(([, patch]) => 'title' in patch)).toEqual([])
  })

  it('never replaces a title the user typed or one from a Jira card', async () => {
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    const typed = await chat({ title: 'Release notes' })
    const card = await chat({ title: 'APP-1 Login', jiraKey: 'APP-1' })
    await settle()
    expect(titles.reads).toEqual([])
    expect(services.jobs.get(typed.id)).toMatchObject({ title: 'Release notes', titleSource: 'user' })
    expect(services.jobs.get(card.id)).toMatchObject({ title: 'APP-1 Login', titleSource: 'jira' })
  })

  it('keeps a rename made while the title was being read', async () => {
    let answer: (title: SessionTitle) => void = () => {}
    titles.next = () => new Promise((resolve) => (answer = resolve))
    const job = await chat()
    await settle()
    expect(titles.reads).toHaveLength(1)
    await handlers['jobs.rename'](job.id, 'My name')
    answer({ title: 'Login redirect fix', source: 'ai' })
    await settle()
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'My name', titleSource: 'user' })
  })

  it('keeps the title, without an error, when the read fails', async () => {
    titles.next = () => Promise.reject(new Error('EACCES'))
    const job = await chat()
    await settle()
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Fix the login bug', titleSource: 'auto' })
    expect(services.jobs.transcript(job.id).map((entry) => entry.item.kind)).not.toContain('error')
  })

  it("renames a job: trimmed, as the user's title, passed on to Claude Code for a local session", async () => {
    const job = await chat()
    await settle()
    const renamed = await handlers['jobs.rename'](job.id, '  Release notes  ')
    expect(renamed).toMatchObject({ id: job.id, title: 'Release notes', titleSource: 'user' })
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Release notes', titleSource: 'user' })
    expect(jobEvents(job.id).at(-1)).toMatchObject({ title: 'Release notes' })
    await settle()
    expect(titles.renames).toEqual([['s-1', 'Release notes', repo.path]])
  })

  it('refuses an empty title and an unknown job', async () => {
    const job = await chat()
    await expect(handlers['jobs.rename'](job.id, '   ')).rejects.toThrow('empty')
    await expect(handlers['jobs.rename']('nope', 'x')).rejects.toThrow('Job not found')
    expect(services.jobs.get(job.id)?.title).toBe('Fix the login bug')
  })

  it("renames a job that has no session yet in Loom only", async () => {
    services.shutdown()
    const job = services.jobs.create({ projectId: projectId(), title: 'Old', kind: 'chat', skill: null, mode: 'auto' })
    await handlers['jobs.rename'](job.id, 'New')
    await settle()
    expect(services.jobs.get(job.id)?.title).toBe('New')
    expect(titles.renames).toEqual([])
  })
})

describe('LoomServices with worktrees', () => {
  let repo: ReturnType<typeof tempRepo>
  let baseDir: string
  let host: FakeHost
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>
  let query: ReturnType<typeof fakeQuery>

  beforeEach(async () => {
    repo = tempRepo()
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'loom-svc-')))
    host = new FakeHost()
    host.folder = repo.path
    query = fakeQuery()
    const database = memoryDatabase()
    services = new LoomServices({
      database,
      queryFn: query.queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      ...machinesFor(database, machineTools(machine, baseDir)),
    })
    handlers = services.handlers()
    await handlers['projects.add']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
    rmSync(baseDir, { recursive: true, force: true, maxRetries: 5 })
  })

  const projectId = () => services.projects.list()[0]!.id
  const start = (branch?: string) => handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Fix it', branch })

  it('gives each new job the choices of the last one created or changed', async () => {
    await expect(handlers['settings.chatChoices']()).resolves.toEqual({ model: 'opus', effort: 'medium', mode: 'auto' })
    const first = await start()
    expect(query.calls[0]?.options?.permissionMode).toBe('auto')

    await handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Go', model: 'sonnet', effort: 'high' })
    await expect(handlers['settings.chatChoices']()).resolves.toEqual({ model: 'sonnet', effort: 'high', mode: 'auto' })

    const changed = await handlers['jobs.setChoices'](first.id, { mode: 'plan' })
    expect(changed).toMatchObject({ model: 'opus', effort: 'medium', mode: 'plan' })
    await expect(handlers['settings.chatChoices']()).resolves.toEqual({ model: 'opus', effort: 'medium', mode: 'plan' })

    await start()
    expect(query.calls.at(-1)?.options).toMatchObject({ permissionMode: 'plan', model: 'opus', effort: 'medium' })
  })

  it("keeps a job's mode when another job's mode changes", async () => {
    const first = await start()
    const second = await start()
    await handlers['jobs.setChoices'](second.id, { mode: 'plan' })
    const modes = new Map((await handlers['jobs.list']()).map((job) => [job.id, job.mode]))
    expect(modes.get(first.id)).toBe('auto')
    expect(modes.get(second.id)).toBe('plan')
  })

  it('keeps the old approval mode setting as the starting mode', async () => {
    services.settings.set('jobs.approvalMode', 'acceptEdits')
    await expect(handlers['settings.chatChoices']()).resolves.toMatchObject({ mode: 'acceptEdits' })
    await start()
    expect(query.calls[0]?.options?.permissionMode).toBe('acceptEdits')
  })

  it("lists the models Claude Code offers in a project's folder", async () => {
    await expect(handlers['models.list'](projectId())).resolves.toEqual([])
    expect(query.calls.at(-1)?.options?.cwd).toBe(repo.path)
  })

  it('shows what is not committed yet in the project folder', async () => {
    writeFileSync(join(repo.path, 'README.md'), 'hello\nmore\n')
    const changes = await handlers['projects.changes'](projectId())
    expect(changes.map((c) => [c.path, c.status])).toEqual([['README.md', 'modified']])
  })

  it('reports whether a project is a repository', async () => {
    await expect(handlers['projects.repo'](projectId())).resolves.toEqual({ branch: 'main', changed: 0 })
  })

  it('starts a job on its own branch and opens its folder', async () => {
    const job = await start('app-1-fix')
    expect(job.worktree).toMatchObject({ branch: 'app-1-fix' })
    expect(existsSync(job.worktree!.root)).toBe(true)
    await handlers['jobs.openFolder'](job.id)
    expect(host.opened).toEqual([job.worktree!.path])
  })

  it('sends an attached image to Claude, keeps it for the conversation, and deletes it with the job', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2])
    const attachments = [{ name: 'shot.png', data: png }]
    const job = await handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: '', attachments })
    expect(job.title).toBe('shot.png')
    const item = services.jobs.transcript(job.id)[0]!.item
    const [sent] = item.kind === 'user' ? item.attachments! : []
    expect(sent).toMatchObject({ name: 'shot.png', kind: 'image', size: 6 })
    const url = `data:image/png;base64,${png.toString('base64')}`
    await expect(handlers['jobs.image'](job.id, sent!.id)).resolves.toBe(url)
    const first = await firstMessage(query.calls.at(-1)!)
    expect(first.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } },
    ])
    await handlers['jobs.remove'](job.id)
    const [folder] = query.calls.at(-1)!.options!.additionalDirectories!
    await vi.waitFor(() => expect(existsSync(folder!)).toBe(false))
  })

  it('creates no job when its attachments are refused', async () => {
    const attachments = [{ name: 'huge.bin', data: new Uint8Array(MAX_FILE_BYTES + 1) }]
    await expect(
      handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'x', attachments }),
    ).rejects.toThrow('huge.bin is too large')
    expect(services.jobs.list()).toEqual([])
  })

  it('runs a job without a branch in the project folder', async () => {
    const job = await start()
    expect(job.worktree).toBeNull()
    await handlers['jobs.openFolder'](job.id)
    expect(host.opened).toEqual([repo.path])
    await expect(handlers['jobs.changes'](job.id)).rejects.toThrow('not its own worktree')
  })

  it('makes no worktree for a job that cannot start', async () => {
    await expect(handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: ' ', branch: 'x' })).rejects.toThrow()
    expect(repo.git('worktree', 'list').trim().split('\n')).toHaveLength(1)
  })

  it('shows the changes made in the worktree', async () => {
    const job = await start('changes')
    writeFileSync(join(job.worktree!.root, 'README.md'), 'hello\nagain\n')
    const changes = await handlers['jobs.changes'](job.id)
    expect(changes.map((c) => [c.path, c.additions])).toEqual([['README.md', 1]])
  })

  it('lists, reads and saves the files in a job worktree', async () => {
    const job = await start('files')
    const scope = { kind: 'job' as const, id: job.id }
    writeFileSync(join(job.worktree!.root, 'notes.md'), 'draft')
    await expect(handlers['files.list'](scope)).resolves.toEqual({ files: ['README.md', 'notes.md'], truncated: false })
    const read = await handlers['files.read'](scope, 'notes.md')
    if (read.kind !== 'text') throw new Error('expected text')
    await expect(handlers['files.write'](scope, 'notes.md', 'final', read.mtimeMs)).resolves.toMatchObject({ ok: true })
    expect(readFileSync(join(job.worktree!.root, 'notes.md'), 'utf8')).toBe('final')
  })

  it('reports a save over a file that changed on disk as a conflict', async () => {
    const job = await start('conflict')
    const scope = { kind: 'job' as const, id: job.id }
    await expect(handlers['files.write'](scope, 'README.md', 'mine', 1)).resolves.toEqual({ ok: false, reason: 'conflict' })
  })

  it('compares a file in a job worktree with where its branch started, and saves the new side', async () => {
    const job = await start('compare')
    const original = readFileSync(join(repo.path, 'README.md'), 'utf8')
    writeFileSync(join(job.worktree!.root, 'README.md'), 'edited\n')
    const sides = await handlers['compare.read']({ kind: 'job', id: job.id }, 'README.md', null)
    expect(sides.before).toEqual({ kind: 'text', text: original })
    expect(sides.after).toMatchObject({ kind: 'text', text: 'edited\n' })
    if (sides.after.kind !== 'text') throw new Error('expected text')
    const saved = await handlers['compare.save']({ kind: 'job', id: job.id }, 'README.md', 'mine\n', sides.after.mtimeMs)
    expect(saved).toMatchObject({ ok: true })
    expect(readFileSync(join(job.worktree!.root, 'README.md'), 'utf8')).toBe('mine\n')
  })

  it('compares project files with the last commit: new files have no before, deleted ones no after', async () => {
    const scope = { kind: 'project' as const, id: projectId() }
    writeFileSync(join(repo.path, 'new.txt'), 'new\n')
    await expect(handlers['compare.read'](scope, 'new.txt', null)).resolves.toMatchObject({
      before: { kind: 'missing' },
      after: { kind: 'text', text: 'new\n' },
    })
    rmSync(join(repo.path, 'README.md'))
    await expect(handlers['compare.read'](scope, 'README.md', null)).resolves.toMatchObject({
      before: { kind: 'text' },
      after: { kind: 'missing' },
    })
  })

  it('reads the before side of a renamed file from its old path', async () => {
    const original = readFileSync(join(repo.path, 'README.md'), 'utf8')
    repo.git('mv', 'README.md', 'MOVED.md')
    const sides = await handlers['compare.read']({ kind: 'project', id: projectId() }, 'MOVED.md', 'README.md')
    expect(sides.before).toEqual({ kind: 'text', text: original })
  })

  it('refuses to compare for a job without its own worktree', async () => {
    const job = await start()
    await expect(handlers['compare.read']({ kind: 'job', id: job.id }, 'README.md', null)).rejects.toThrow('own branch')
  })

  it('shows the project folder for a job without its own worktree', async () => {
    const job = await start()
    await expect(handlers['files.list']({ kind: 'job', id: job.id })).resolves.toEqual({ files: ['README.md'], truncated: false })
  })

  it("lists and reads a project's own folder", async () => {
    const scope = { kind: 'project' as const, id: projectId() }
    writeFileSync(join(repo.path, 'notes.md'), 'draft')
    await expect(handlers['files.list'](scope)).resolves.toEqual({ files: ['README.md', 'notes.md'], truncated: false })
    await expect(handlers['files.read'](scope, 'notes.md')).resolves.toMatchObject({ kind: 'text', text: 'draft' })
  })

  it('deletes a clean worktree with its job, keeping the branch', async () => {
    const job = await start('clean')
    await handlers['jobs.remove'](job.id)
    expect(existsSync(job.worktree!.root)).toBe(false)
    expect(services.jobs.get(job.id)).toBeNull()
    expect(host.questions).toEqual([])
    expect(repo.git('branch', '--list', 'clean')).toContain('clean')
  })

  it("ends a job's process before deleting its worktree, which Windows refuses while it runs there", async () => {
    const job = await start('busy')
    const halt = services.manager.halt.bind(services.manager)
    const seen: boolean[] = []
    services.manager.halt = async (jobId) => {
      await halt(jobId)
      seen.push(existsSync(job.worktree!.root))
    }
    await handlers['jobs.remove'](job.id)
    expect(seen).toEqual([true])
    expect(existsSync(job.worktree!.root)).toBe(false)
  })

  it('asks before losing uncommitted work, and keeps everything on Cancel', async () => {
    const job = await start('dirty')
    writeFileSync(join(job.worktree!.root, 'wip.txt'), 'unsaved')
    host.confirmAnswer = false
    await handlers['jobs.remove'](job.id)
    expect(host.questions[0]).toContain("aren't committed")
    expect(services.jobs.get(job.id)).not.toBeNull()
    expect(existsSync(job.worktree!.root)).toBe(true)

    host.confirmAnswer = true
    await handlers['jobs.remove'](job.id)
    expect(services.jobs.get(job.id)).toBeNull()
    expect(existsSync(job.worktree!.root)).toBe(false)
  })

  it('removing a project leaves worktrees with unsaved work on disk', async () => {
    const clean = await start('a')
    const dirty = await start('b')
    writeFileSync(join(dirty.worktree!.root, 'wip.txt'), 'unsaved')
    await handlers['projects.remove'](projectId())
    expect(existsSync(clean.worktree!.root)).toBe(false)
    expect(existsSync(dirty.worktree!.root)).toBe(true)
    expect(services.jobs.list()).toEqual([])
  })
})

describe('LoomServices with linked project folders', () => {
  class FakeScanner extends RepoScanner {
    repos: string[] | null = []
    failure: Error | null = null
    calls = 0
    override listRepos(): Promise<string[] | null> {
      this.calls++
      if (this.failure) return Promise.reject(this.failure)
      return Promise.resolve(this.repos)
    }
  }

  let repo: ReturnType<typeof tempRepo>
  let host: FakeHost
  let scanner: FakeScanner
  let clock: number
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>

  const projectEvents = () => host.events.filter((event) => event.type === 'projects').length

  beforeEach(async () => {
    repo = tempRepo()
    host = new FakeHost()
    host.folder = '/repos'
    scanner = new FakeScanner(machine)
    scanner.repos = [repo.path, '/repos/other']
    clock = 0
    const database = memoryDatabase()
    services = new LoomServices({
      database,
      queryFn: fakeQuery().queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      ...machinesFor(database, { ...machineTools(machine, tmpdir()), scanner }),
      now: () => clock,
    })
    handlers = services.handlers()
    await handlers['projects.linkRoot']()
  })

  afterEach(() => {
    services.shutdown()
    repo.cleanup()
  })

  it('links a folder and lists its repos as projects', async () => {
    const { projects, roots } = await handlers['projects.list']()
    expect(roots).toMatchObject([{ name: 'repos', path: '/repos', hiddenCount: 0 }])
    expect(projects.map((p) => [p.path, p.rootId])).toEqual(
      [repo.path, '/repos/other'].sort((a, b) => basename(a).localeCompare(basename(b))).map((p) => [p, roots[0]!.id]),
    )
    expect(projectEvents()).toBe(1)
  })

  it('rescan emits only when something changed', async () => {
    await services.rescan(true)
    expect(projectEvents()).toBe(1)
    scanner.repos = [...scanner.repos!, '/repos/new']
    await services.rescan(true)
    expect(projectEvents()).toBe(2)
  })

  it('rescans within 2 s are skipped', async () => {
    const before = scanner.calls
    clock = 10_000
    await services.rescan()
    clock = 10_500
    await services.rescan()
    clock = 11_500
    await services.rescan()
    expect(scanner.calls - before).toBe(1)
    clock = 12_500
    await services.rescan()
    expect(scanner.calls - before).toBe(2)
  })

  it('a manual rescan fails when a local folder cannot be scanned', async () => {
    scanner.failure = new Error('EACCES: permission denied')
    await expect(handlers['projects.rescan']()).rejects.toThrow('EACCES')
  })

  it('skips a root that is missing', async () => {
    scanner.repos = null
    await services.rescan(true)
    expect((await handlers['projects.list']()).projects).toHaveLength(2)
    expect(projectEvents()).toBe(1)
  })

  it('removing a linked repo hides it and keeps its jobs', async () => {
    const project = (await handlers['projects.list']()).projects.find((p) => p.path === repo.path)!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await handlers['projects.remove'](project.id)
    expect(services.jobs.list()).toHaveLength(1)
    const lists = await handlers['projects.list']()
    expect(lists.projects.map((p) => p.path)).toEqual(['/repos/other'])
    expect(lists.roots[0]!.hiddenCount).toBe(1)
    await handlers['projects.showHidden'](lists.roots[0]!.id)
    expect((await handlers['projects.list']()).projects).toHaveLength(2)
  })

  it("won't hide a repo while one of its jobs is running or waiting for approval", async () => {
    const project = (await handlers['projects.list']()).projects.find((p) => p.path === repo.path)!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    for (const status of ['running', 'needs-approval'] as const) {
      services.jobs.update(job.id, { status })
      await expect(handlers['projects.remove'](project.id)).rejects.toThrow('still working')
      expect((await handlers['projects.list']()).projects.map((p) => p.id)).toContain(project.id)
    }
  })

  it('unlinking keeps repos with jobs as projects of their own', async () => {
    const lists = await handlers['projects.list']()
    const project = lists.projects.find((p) => p.path === repo.path)!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await handlers['projects.unlinkRoot'](lists.roots[0]!.id)
    expect(await handlers['projects.list']()).toEqual({ projects: [{ ...project, rootId: null }], roots: [], general: [] })
  })
})

describe('LoomServices with a remote host', () => {
  let repo: ReturnType<typeof tempRepo>
  let home: string
  let host: FakeHost
  let remote: Host
  let coder: TestCli
  let machines: MachineRegistry
  let connectTools: ReturnType<typeof vi.fn<(host: Host) => Promise<MachineTools>>>
  let services: LoomServices
  let handlers: ReturnType<LoomServices['handlers']>
  let standIn: StandInMachine
  let query: ReturnType<typeof fakeQuery>
  let titles: FakeTitles

  beforeEach(() => {
    repo = tempRepo()
    home = realpathSync(mkdtempSync(join(tmpdir(), 'loom-home-')))
    host = new FakeHost()
    const database = memoryDatabase()
    standIn = new StandInMachine(home)
    titles = new FakeTitles()
    query = fakeQuery({
      messages: oneTurn,
      commands: [{ name: 'deploy', description: 'Deploy', argumentHint: '' }],
      models: [{ value: 'opus', displayName: 'Opus', description: 'Most capable', supportedEffortLevels: ['high'] }],
    })
    connectTools = vi.fn(() => Promise.resolve(machineTools(standIn, join(home, '.loom', 'worktrees'))))
    const built = machinesFor(database, machineTools(machine, tmpdir()), { connectTools })
    coder = built.coder
    machines = built.machines
    remote = built.hosts.add({ workspace: 'alice/dev', agent: 'main' })
    services = new LoomServices({
      database,
      queryFn: query.queryFn,
      host,
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      claudeExecutable: '/local/claude',
      titles,
      ...built,
    })
    handlers = services.handlers()
  })

  afterEach(() => {
    services.shutdown()
    machines.closeAll()
    repo.cleanup()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  })

  const addProject = () => handlers['projects.add']({ hostId: remote.id, path: repo.path })

  it('adds a folder in the workspace as a project of that host', async () => {
    const project = await addProject()
    expect(project).toMatchObject({ path: repo.path, hostId: remote.id, rootId: null })
    expect(host.events).toEqual([])
  })

  it("lists, reads and saves the project's files on the workspace, guarded by the workspace's modified time", async () => {
    const project = (await addProject())!
    const scope = { kind: 'project' as const, id: project.id }
    writeFileSync(join(repo.path, 'notes.md'), 'draft')
    await expect(handlers['files.list'](scope)).resolves.toEqual({ files: ['README.md', 'notes.md'], truncated: false })
    const read = await handlers['files.read'](scope, 'notes.md')
    if (read.kind !== 'text') throw new Error('expected text')
    expect(read.mtimeMs).toBe(statSync(join(repo.path, 'notes.md')).mtimeMs + 7000)
    const saved = await handlers['files.write'](scope, 'notes.md', 'final', read.mtimeMs)
    expect(saved).toEqual({ ok: true, mtimeMs: statSync(join(repo.path, 'notes.md')).mtimeMs + 7000 })
    expect(readFileSync(join(repo.path, 'notes.md'), 'utf8')).toBe('final')
    expect(connectTools).toHaveBeenCalledTimes(1)
  })

  it("reports a save as a conflict when the workspace's modified time differs", async () => {
    const project = (await addProject())!
    const scope = { kind: 'project' as const, id: project.id }
    const localClock = statSync(join(repo.path, 'README.md')).mtimeMs
    await expect(handlers['files.write'](scope, 'README.md', 'mine', localClock)).resolves.toEqual({
      ok: false,
      reason: 'conflict',
    })
    expect(readFileSync(join(repo.path, 'README.md'), 'utf8')).toBe('hello\n')
  })

  it("shows the workspace repository's uncommitted changes", async () => {
    const project = (await addProject())!
    writeFileSync(join(repo.path, 'README.md'), 'hello\nmore\n')
    const changes = await handlers['projects.changes'](project.id)
    expect(changes.map((c) => [c.path, c.status])).toEqual([['README.md', 'modified']])
    await expect(handlers['projects.repo'](project.id)).resolves.toEqual({ branch: 'main', changed: 1 })
  })

  it("puts a job's worktree under the workspace's home", async () => {
    const project = (await addProject())!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it', branch: 'app-2' })
    expect(job.worktree!.root).toBe(join(home, '.loom', 'worktrees', basename(repo.path), 'app-2'))
    expect(existsSync(job.worktree!.root)).toBe(true)
    await handlers['jobs.remove'](job.id)
    expect(existsSync(job.worktree!.root)).toBe(false)
  })

  it("deletes a job whose workspace is stopped, leaving its worktree on the workspace untouched", async () => {
    const project = (await addProject())!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it', branch: 'app-3' })
    machines.closeAll()
    coder.workspaceStatus = 'stopped'
    await expect(handlers['jobs.remove'](job.id)).resolves.toBeUndefined()
    expect((await handlers['jobs.list']()).map((listed) => listed.id)).not.toContain(job.id)
    expect(existsSync(job.worktree!.root)).toBe(true)
    expect(host.questions).toEqual([])
  })

  it('rejects file access with the stopped message when the workspace is stopped', async () => {
    const project = (await addProject())!
    machines.closeAll()
    coder.workspaceStatus = 'stopped'
    await expect(handlers['files.list']({ kind: 'project', id: project.id })).rejects.toThrow('alice/dev is stopped.')
  })

  it("rescans skip a workspace's linked folder while it isn't connected", async () => {
    const root = await handlers['projects.linkRoot']({ hostId: remote.id, path: home })
    expect(root).toMatchObject({ path: home, hostId: remote.id })
    machines.closeAll()
    const [connects, lists] = [connectTools.mock.calls.length, coder.listCalls]
    await services.rescan(true)
    expect(connectTools.mock.calls.length).toBe(connects)
    expect(coder.listCalls).toBe(lists)
  })

  it('connects at start to a running workspace your repos are on, and picks up repos added there meanwhile', async () => {
    await handlers['projects.linkRoot']({ hostId: remote.id, path: home })
    machines.closeAll()
    const added = join(home, 'new-repo')
    mkdirSync(join(added, '.git'), { recursive: true })
    await services.connectWorkspaces(true)
    expect(machines.connected(remote.id)).toBe(true)
    expect((await handlers['projects.list']()).projects.map((p) => p.path)).toContain(added)
  })

  it('never starts a stopped workspace, and leaves it to Start on focus', async () => {
    await addProject()
    machines.closeAll()
    coder.workspaceStatus = 'stopped'
    const start = vi.spyOn(coder, 'start')
    await services.connectWorkspaces(true)
    expect(machines.connected(remote.id)).toBe(false)
    expect(machines.states()).toContainEqual(expect.objectContaining({ hostId: remote.id, connection: 'stopped' }))
    const lists = coder.listCalls
    await services.connectWorkspaces()
    expect(coder.listCalls).toBe(lists)
    expect(start).not.toHaveBeenCalled()
  })

  it('retries an unreachable workspace on focus at most once a minute', async () => {
    await addProject()
    machines.closeAll()
    connectTools.mockRejectedValue(new Error('no route'))
    await services.connectWorkspaces()
    await services.connectWorkspaces()
    expect(connectTools).toHaveBeenCalledTimes(2)
  })

  it('leaves workspaces without repos alone', async () => {
    await services.connectWorkspaces(true)
    expect(coder.listCalls).toBe(0)
  })

  it("keeps a workspace folder's projects when its scan fails during a rescan", async () => {
    await handlers['projects.linkRoot']({ hostId: remote.id, path: home })
    const { scanner } = await machines.tools(remote.id)
    vi.spyOn(scanner, 'listRepos').mockRejectedValue(new Error('Lost the connection to alice/dev'))
    await expect(handlers['projects.rescan']()).resolves.toBeUndefined()
  })

  it('opens a remote job in VS Code through the Coder extension', async () => {
    const project = (await addProject())!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await handlers['jobs.openFolder'](job.id)
    expect(host.opened).toEqual([])
    expect(host.external).toEqual([
      `vscode://coder.coder-remote/open?owner=alice&workspace=dev&folder=${encodeURIComponent(repo.path)}&agent=main`,
    ])
  })

  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const spawnOptions = (args: string[]): SpawnOptions => ({
    command: '/local/claude',
    args,
    cwd: repo.path,
    env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', ANTHROPIC_API_KEY: 'secret' },
    signal: new AbortController().signal,
  })

  it("runs a job without a branch on the workspace, in the project's folder there, never with the local CLI", async () => {
    const project = (await addProject())!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await vi.waitFor(() => expect(query.calls.length).toBeGreaterThan(0))
    const options = query.calls.at(-1)!.options!
    expect(options.cwd).toBe(repo.path)
    expect(options).not.toHaveProperty('pathToClaudeCodeExecutable')
    options.spawnClaudeCodeProcess!(spawnOptions(['--foo']))
    expect(standIn.spawned).toHaveLength(1)
    const [spawned] = standIn.spawned
    expect(spawned!.command).toBe('bash')
    expect(spawned!.args[0]).toBe('-lc')
    expect(spawned!.args[1]).toContain(`'/opt/claude/bin/claude' "$@"`)
    expect(spawned!.args[1]).toContain(`'${job.id}.pid'`)
    expect(spawned!.args.slice(2)).toEqual(['claude', '--foo'])
    expect(spawned!.args.join(' ')).not.toContain('/local/claude')
    expect(spawned!.options).toMatchObject({ cwd: repo.path, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' } })
  })

  it('copies an attached file to the workspace, tells Claude its path there, and deletes it with the job', async () => {
    const project = (await addProject())!
    const attachments = [{ name: 'build.log', data: Buffer.from([0, 255, 10]) }]
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Why?', attachments })
    const folder = join(home, '.loom', 'attachments', job.id)
    const [name] = readdirSync(folder)
    expect(name).toMatch(/^[0-9a-f]{8}-build\.log$/)
    expect(readFileSync(join(folder, name!))).toEqual(Buffer.from([0, 255, 10]))
    await vi.waitFor(() => expect(query.calls.length).toBeGreaterThan(0))
    expect(query.calls.at(-1)!.options!.additionalDirectories).toEqual([folder])
    const first = await firstMessage(query.calls.at(-1)!)
    expect(first.message.content).toBe(`Why?\n\nAttached files:\n- ${join(folder, name!)}`)
    await handlers['jobs.remove'](job.id)
    await vi.waitFor(() => expect(existsSync(folder)).toBe(false))
  })

  it("reads a workspace job's title on the workspace, and keeps a rename in Loom", async () => {
    titles.next = () => Promise.resolve({ title: 'Login redirect fix', source: 'ai' })
    const project = (await addProject())!
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await settle()
    expect(titles.reads.map((read) => read.context)).toEqual([{ cwd: repo.path, machine: standIn }])
    expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' })
    await handlers['jobs.rename'](job.id, 'Mine')
    await settle()
    expect(titles.renames).toEqual([])
  })

  it('checks Claude Code in a workspace once and reuses the answer', async () => {
    const project = (await addProject())!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'one' })
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'two' })
    await flush()
    expect(standIn.claudeChecks).toHaveLength(1)
  })

  it('fails a remote job with the reason when Claude Code is missing there', async () => {
    const project = (await addProject())!
    vi.spyOn(standIn, 'exec').mockRejectedValue(new CommandError('not found', 127))
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await flush()
    expect(jobs(services, job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' })
    expect(services.jobs.transcript(job.id).at(-1)?.item).toMatchObject({
      kind: 'error',
      message: expect.stringContaining("Claude Code isn't installed in alice/dev."),
    })
  })

  it("lists the skills Claude Code sees inside the workspace", async () => {
    const project = (await addProject())!
    const skills = await handlers['skills.list'](project.id)
    expect(skills.map((skill) => skill.name)).toEqual(['deploy'])
    const options = query.calls.at(-1)!.options!
    expect(options.cwd).toBe(repo.path)
    expect(options).not.toHaveProperty('pathToClaudeCodeExecutable')
    options.spawnClaudeCodeProcess!(spawnOptions(['--bar']))
    expect(standIn.spawned.at(-1)!.args.slice(2)).toEqual(['claude', '--bar'])
  })

  it('lists the models Claude Code offers inside the workspace', async () => {
    const project = (await addProject())!
    const models = await handlers['models.list'](project.id)
    expect(models).toEqual([{ value: 'opus', displayName: 'Opus', description: 'Most capable', efforts: ['high'] }])
    const options = query.calls.at(-1)!.options!
    expect(options.cwd).toBe(repo.path)
    expect(options).not.toHaveProperty('pathToClaudeCodeExecutable')
    options.spawnClaudeCodeProcess!(spawnOptions(['--bar']))
    expect(standIn.spawned.at(-1)!.args.slice(2)).toEqual(['claude', '--bar'])
  })

  it('checks the login inside a workspace when asked for that host', async () => {
    await expect(handlers['auth.check'](remote.id)).resolves.toMatchObject({ status: 'not-logged-in' })
    expect(query.calls.at(-1)!.options!.cwd).toBe(home)
    expect(query.calls.at(-1)!.options!.spawnClaudeCodeProcess).toBeDefined()
    await expect(handlers['auth.check']()).resolves.toMatchObject({ status: 'not-logged-in' })
    expect(query.calls.at(-1)!.options!.pathToClaudeCodeExecutable).toBe('/local/claude')
  })

  it('browses folders in the workspace from its home, hiding dot folders', async () => {
    for (const name of ['b', 'a', '.cache']) mkdirSync(join(home, name))
    writeFileSync(join(home, 'file.txt'), 'x')
    await expect(handlers['hosts.browse'](remote.id, null)).resolves.toEqual({
      path: home,
      parent: dirname(home),
      folders: ['a', 'b'],
    })
    await expect(handlers['hosts.browse'](remote.id, join(home, 'a'))).resolves.toEqual({
      path: join(home, 'a'),
      parent: home,
      folders: [],
    })
  })

  it('lists, adds and removes workspaces and passes the Coder CLI through', async () => {
    await expect(handlers['coder.status']()).resolves.toMatchObject({ state: 'ready' })
    await expect(handlers['coder.workspaces']()).resolves.toEqual([
      { workspace: 'alice/dev', status: 'running', agents: ['main'] },
    ])
    const added = await handlers['hosts.add']({ workspace: 'alice/other', agent: null })
    await addProject()
    const { hosts, states } = await handlers['hosts.list']()
    expect(hosts.map((h) => h.workspace).sort()).toEqual(['alice/dev', 'alice/other'])
    expect(states).toEqual([{ hostId: remote.id, connection: 'connected', message: null }])
    await handlers['hosts.remove'](added.id)
    expect((await handlers['hosts.list']()).hosts.map((h) => h.id)).toEqual([remote.id])
  })
})

const jobs = (services: LoomServices, jobId: string) => services.jobs.get(jobId)

describe('LoomServices when a workspace connection drops', () => {
  it('tells the job manager, with the workspace name', async () => {
    const database = memoryDatabase()
    const closeListeners: (() => void)[] = []
    const session = {
      exec: vi.fn(),
      sftp: () => Promise.resolve({ realpath: () => Promise.resolve('/home/alice') } as unknown as SftpLike),
      close: vi.fn(),
      onClose: (listener: () => void) => void closeListeners.push(listener),
    } satisfies SshSession
    const built = machinesFor(database, machineTools(machine, tmpdir()), { connect: () => Promise.resolve(session) })
    const remote = built.hosts.add({ workspace: 'alice/dev', agent: null })
    const services = new LoomServices({
      database,
      queryFn: fakeQuery().queryFn,
      host: new FakeHost(),
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      ...built,
    })
    const lost = vi.spyOn(services.manager, 'connectionLost')
    await built.machines.tools(remote.id)
    closeListeners.forEach((listener) => listener())
    expect(lost).toHaveBeenCalledWith(remote.id, 'alice/dev')
    services.shutdown()
  })
})
