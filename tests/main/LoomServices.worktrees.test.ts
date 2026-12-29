import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FILE_BYTES } from '@shared/attachments'
import { LoomServices } from '../../src/main/LoomServices'
import { machineTools } from '../../src/main/machines/MachineRegistry'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase, tempRepo } from '../fixtures'
import { firstMessage, machine, machinesFor } from '../fixtures/services'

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

  it('sends the last message again with its files, once however often you ask', async () => {
    const attachments = [{ name: 'shot.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }, { name: 'a.log', data: Buffer.from('x') }]
    const job = await handlers['jobs.create']({ projectId: projectId(), kind: 'chat', prompt: 'Why?', attachments })
    const said = () => services.jobs.transcript(job.id).filter(({ item }) => item.kind === 'user')
    // The fake session ends at once, failing the turn.
    await vi.waitFor(() => expect(services.jobs.get(job.id)!.lastOutcome).toBe('failed'))
    services.jobs.update(job.id, { status: 'running' })
    await handlers['jobs.retry'](job.id)
    expect(said()).toHaveLength(1)

    services.jobs.update(job.id, { status: 'failed' })
    await Promise.all([handlers['jobs.retry'](job.id), handlers['jobs.retry'](job.id)])
    expect(said()).toHaveLength(2)
    expect(said()[1]!.item).toEqual(said()[0]!.item)
    const { content } = (await firstMessage(query.calls.at(-1)!)).message
    expect(content).toEqual([
      expect.objectContaining({ type: 'image' }),
      { type: 'text', text: expect.stringMatching(/^Why\?\n\nAttached files:\n- .*a\.log$/) },
    ])
  })

  it('saves a conversation where you say, and nowhere when you cancel', async () => {
    const job = await start()
    await handlers['jobs.saveConversation'](job.id)
    host.savePath = join(baseDir, 'saved.md')
    await handlers['jobs.saveConversation'](job.id)
    expect(host.offeredNames).toEqual(['Fix it.md', 'Fix it.md'])
    expect(readFileSync(host.savePath, 'utf8')).toMatch(/^# Fix it\n[^]*## You\n\nFix it\n$/)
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
