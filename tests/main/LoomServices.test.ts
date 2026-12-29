import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LoomServices } from '../../src/main/LoomServices'
import { machineTools } from '../../src/main/machines/MachineRegistry'
import type { SftpLike, SshSession } from '../../src/main/machines/SshSession'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase } from '../fixtures'
import { machine, machinesFor } from '../fixtures/services'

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
