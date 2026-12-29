import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { LoomEvent } from '@shared/models'
import { LoomServices } from '../../src/main/LoomServices'
import { CoderCli } from '../../src/main/machines/CoderCli'
import { HostStore } from '../../src/main/machines/HostStore'
import { LocalMachine } from '../../src/main/machines/LocalMachine'
import { MachineRegistry, machineTools } from '../../src/main/machines/MachineRegistry'
import { FakeHost, FakeJiraAuth, FakeToolCaller, memoryDatabase } from '../fixtures'

/** Runs against the Claude Code login on this machine (`npm run test:smoke`); a few short Haiku turns, a few cents of usage. */
const machine = new LocalMachine()

describe('real Claude Code', () => {
  // Ask me: the usual auto mode writes the file without a prompt.
  const choices = { model: 'haiku', effort: null, mode: 'default' as const }
  const folder = mkdtempSync(join(tmpdir(), 'loom-smoke-'))
  const events: LoomEvent[] = []
  const host = new FakeHost()
  host.folder = folder
  host.onEvent = (event) => {
    events.push(event)
    // Approve every tool call, as a user clicking "Allow" would.
    if (event.type === 'permission') services.broker.respond(event.request.id, 'allow')
  }
  const database = memoryDatabase()
  const hosts = new HostStore(database)
  const coder = new CoderCli()
  const services = new LoomServices({
    database,
    queryFn: query,
    host,
    atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
    machines: new MachineRegistry({
      hosts,
      cli: coder,
      local: machineTools(machine, join(folder, '.worktrees')),
      emit: () => {},
    }),
    hosts,
    coder,
  })
  const handlers = services.handlers()

  afterAll(async () => {
    services.shutdown()
    // On Windows the CLI (and anything it started) can hold the folder for a while after closing.
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        rmSync(folder, { recursive: true, force: true })
        return
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    console.warn(`Could not remove ${folder}; delete it by hand.`)
  })

  const waitForIdle = async (jobId: string) => {
    for (let i = 0; i < 600; i++) {
      const job = services.jobs.get(jobId)
      if (job && (job.status === 'idle' || job.status === 'failed')) return job
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error('Job did not finish')
  }

  it('sees the machine login', async () => {
    const auth = await handlers['auth.check']()
    console.log('auth:', auth)
    expect(auth.status).toBe('ok')
  })

  it('lists skills for a folder', async () => {
    const project = await handlers['projects.add']()
    const skills = await handlers['skills.list'](project!.id)
    console.log(`skills: ${skills.length}`, skills.slice(0, 5).map((s) => s.name))
    expect(Array.isArray(skills)).toBe(true)
  })

  it('runs a job that writes a file through a permission prompt, then resumes it', async () => {
    const [project] = (await handlers['projects.list']()).projects
    const job = await handlers['jobs.create']({
      projectId: project!.id,
      kind: 'chat',
      prompt: 'Create a file named hello.txt in the current folder containing exactly: loom. Then reply DONE.',
      ...choices,
    })
    const finished = await waitForIdle(job.id)
    expect(finished.status).toBe('idle')
    expect(finished.sessionId).toBeTruthy()
    expect(readFileSync(join(folder, 'hello.txt'), 'utf8').trim()).toBe('loom')
    expect(events.some((e) => e.type === 'permission')).toBe(true)
    expect(events.some((e) => e.type === 'delta')).toBe(true)

    services.manager.shutdown()
    await handlers['jobs.send'](job.id, 'What exact text did you put in that file? Reply with only the text.')
    const resumed = await waitForIdle(job.id)
    const transcript = await handlers['jobs.transcript'](job.id)
    const lastReply = transcript.filter((e) => e.item.kind === 'assistant').at(-1)?.item
    console.log('cost:', resumed.costUsd, 'last reply:', lastReply)
    expect(resumed.status).toBe('idle')
    expect(lastReply && 'text' in lastReply ? lastReply.text.toLowerCase() : '').toContain('loom')
  })
  const say = async (prompt: string, branch?: string) => {
    const project = (await handlers['projects.list']()).projects[0] ?? (await handlers['projects.add']())
    return handlers['jobs.create']({ projectId: project!.id, kind: 'chat', prompt, branch, ...choices })
  }
  const waitFor = async (what: string, ready: () => boolean) => {
    for (let i = 0; i < 400; i++) {
      if (ready()) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Timed out waiting for ${what}`)
  }
  const replies = async (jobId: string) =>
    (await handlers['jobs.transcript'](jobId)).flatMap(({ item }) => (item.kind === 'assistant' ? [item.text] : [])).join('\n')

  it('answers a follow-up sent during a turn before the job ends', async () => {
    const job = await say('Write a 150-word story about a loom.')
    await waitFor('the first words', () => events.some((e) => e.type === 'delta' && e.jobId === job.id))
    await handlers['jobs.send'](job.id, 'Also reply with the single word PINEAPPLE.')
    await waitForIdle(job.id)
    expect(await replies(job.id)).toContain('PINEAPPLE')
  })

  it('stops a turn, then answers the next message', async () => {
    const job = await say('Write a 2000-word story about a loom.')
    await waitFor('the first words', () => events.some((e) => e.type === 'delta' && e.jobId === job.id))
    await handlers['jobs.stop'](job.id)
    expect(await waitForIdle(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'stopped' })
    // What Claude had written so far stays in the conversation.
    const streamed = events.flatMap((e) => (e.type === 'delta' && e.jobId === job.id ? [e.text] : [])).join('')
    expect(await replies(job.id)).toContain(streamed.trim().slice(0, 40))
    console.log('kept:', (await replies(job.id)).length, 'of', streamed.length)
    await handlers['jobs.send'](job.id, 'Forget the story. Reply with only the word MANGO.')
    expect(await waitForIdle(job.id)).toMatchObject({ status: 'idle', lastOutcome: 'done' })
    expect(await replies(job.id)).toContain('MANGO')
  })

  it('deletes a job and its worktree while its process is still open', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder })
    git('init', '-q')
    git('add', 'hello.txt')
    git('commit', '-qm', 'start')
    const job = await say('Reply with only the word OK.', 'smoke-delete')
    await waitForIdle(job.id)
    const root = services.jobs.get(job.id)!.worktree!.root
    expect(existsSync(root)).toBe(true)
    await handlers['jobs.remove'](job.id)
    expect(existsSync(root)).toBe(false)
    expect(services.jobs.get(job.id)).toBeNull()
  })
})
