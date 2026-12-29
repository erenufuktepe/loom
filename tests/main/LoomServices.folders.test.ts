import { tmpdir } from 'node:os'
import { basename } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoomServices } from '../../src/main/LoomServices'
import { machineTools } from '../../src/main/machines/MachineRegistry'
import { RepoScanner } from '../../src/main/projects/RepoScanner'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'
import { flush, machine, machinesFor } from '../fixtures/services'

describe('LoomServices with linked project folders', () => {
  class FakeScanner extends RepoScanner {
    repos: string[] | null = []
    failure: Error | null = null
    calls = 0
    /** Answers for one folder instead of the shared ones. */
    readonly byRoot = new Map<string, () => Promise<string[] | null>>()
    override listRepos(root: string): Promise<string[] | null> {
      this.calls++
      const own = this.byRoot.get(root)
      if (own) return own()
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

  it('focus rescans wait for one that is still running, on a slow folder', async () => {
    let finish: (repos: string[]) => void = () => {}
    const slow = vi.spyOn(scanner, 'listRepos').mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    clock = 10_000
    const first = services.rescan()
    clock = 20_000
    await services.rescan()
    await flush()
    expect(slow).toHaveBeenCalledTimes(1)
    finish(scanner.repos!)
    await first
    clock = 30_000
    const next = services.rescan()
    await flush()
    expect(slow).toHaveBeenCalledTimes(2)
    finish(scanner.repos!)
    await next
  })

  it('a folder unlinked while it is scanned adds nothing', async () => {
    let finish: (repos: string[]) => void = () => {}
    vi.spyOn(scanner, 'listRepos').mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const scan = services.rescan(true)
    await flush()
    await handlers['projects.unlinkRoot'](services.projects.roots()[0]!.id)
    finish([repo.path])
    await scan
    expect(await handlers['projects.list']()).toMatchObject({ projects: [], roots: [] })
  })

  it('a manual rescan fails when a local folder cannot be scanned', async () => {
    scanner.failure = new Error('EACCES: permission denied')
    await expect(handlers['projects.rescan']()).rejects.toThrow('EACCES')
  })

  it('scans folders side by side: a slow or failing one leaves the others alone', async () => {
    const roots = services.projects
    roots.addRoot('/bad')
    roots.addRoot('/slow')
    let finish: (repos: string[]) => void = () => {}
    scanner.byRoot.set('/bad', () => Promise.reject(new Error('EIO')))
    scanner.byRoot.set('/slow', () => new Promise((resolve) => (finish = resolve)))
    scanner.repos = [...scanner.repos!, '/repos/new']
    const scan = services.rescan(true)
    await flush()
    expect(roots.list().map((project) => project.path)).toContain('/repos/new')
    finish(['/slow/late'])
    await expect(scan).rejects.toThrow('EIO')
    expect(roots.list().map((project) => project.path)).toContain('/slow/late')
    expect(projectEvents()).toBe(2)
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
