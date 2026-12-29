import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Host } from '@shared/models'
import { LoomServices } from '../../src/main/LoomServices'
import { machineTools, type MachineRegistry, type MachineTools } from '../../src/main/machines/MachineRegistry'
import { CommandError } from '../../src/main/platform/runCommand'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'
import { FakeTitles, StandInMachine, type TestCli, firstMessage, flush, machine, machinesFor, oneTurn } from '../fixtures/services'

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
    await vi.waitFor(() =>
      expect(services.jobs.get(job.id)).toMatchObject({ title: 'Login redirect fix', titleSource: 'ai' }),
    )
    expect(titles.reads.map((read) => read.context)).toEqual([{ cwd: repo.path, machine: standIn }])
    await handlers['jobs.rename'](job.id, 'Mine')
    await flush()
    expect(titles.renames).toEqual([])
  })

  it('checks Claude Code in a workspace once and reuses the answer', async () => {
    const project = (await addProject())!
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'one' })
    await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'two' })
    await vi.waitFor(() => expect(query.calls).toHaveLength(2))
    expect(standIn.claudeChecks).toHaveLength(1)
  })

  it('fails a remote job with the reason when Claude Code is missing there', async () => {
    const project = (await addProject())!
    vi.spyOn(standIn, 'exec').mockRejectedValue(new CommandError('not found', 127))
    const job = await handlers['jobs.create']({ projectId: project.id, kind: 'chat', prompt: 'Fix it' })
    await vi.waitFor(() =>
      expect(services.jobs.get(job.id)).toMatchObject({ status: 'failed', lastOutcome: 'failed' }),
    )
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
