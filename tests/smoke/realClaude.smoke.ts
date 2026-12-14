import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

/** Runs against the Claude Code login on this machine (`npm run test:smoke`); two short turns, roughly $0.50 of usage. */
const machine = new LocalMachine()

describe('real Claude Code', () => {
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
})
