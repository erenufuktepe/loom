import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Host, Job, Project } from '@shared/models'
import { LoomServices } from '../../src/main/LoomServices'
import { CoderCli } from '../../src/main/machines/CoderCli'
import { HostStore } from '../../src/main/machines/HostStore'
import type { ProcessMachine } from '../../src/main/machines/Machine'
import { MachineRegistry, type MachineTools } from '../../src/main/machines/MachineRegistry'
import { checkRemoteClaude, killStale, launcherScript } from '../../src/main/machines/remoteClaude'
import { FakeHost, FakeJiraAuth, FakeToolCaller, memoryDatabase } from '../fixtures'

/**
 * Opt-in smoke test against a real Coder workspace; it needs the VPN, a `coder login`, and Claude Code installed in
 * the workspace. One short job turn runs (real usage). Skipped unless both variables are set:
 *
 *   LOOM_CODER_WORKSPACE=<owner/name> LOOM_CODER_FOLDER=<path to a repo in the workspace> npm run test:smoke -- coder
 *   e.g. LOOM_CODER_WORKSPACE=alice/dev LOOM_CODER_FOLDER=/home/coder/app
 *
 * PowerShell:
 *
 *   $env:LOOM_CODER_WORKSPACE='<owner/name>'; $env:LOOM_CODER_FOLDER='<path to a repo in the workspace>'; npm run test:smoke -- coder
 *
 * Optional: LOOM_CODER_AGENT=<agent name> for a workspace with several agents.
 * Uses an in-memory database; your Loom data is never touched. The temporary host and project are removed at the end.
 */
const workspace = process.env.LOOM_CODER_WORKSPACE
const folder = process.env.LOOM_CODER_FOLDER
const agent = process.env.LOOM_CODER_AGENT || null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.runIf(Boolean(workspace && folder))('Coder workspace', () => {
  const host = new FakeHost()
  host.onEvent = (event) => {
    // Approve every tool call, as a user clicking "Allow" would.
    if (event.type === 'permission') services.broker.respond(event.request.id, 'allow')
  }
  const database = memoryDatabase()
  const hosts = new HostStore(database)
  const coder = new CoderCli()
  const machines = new MachineRegistry({
    hosts,
    cli: coder,
    // Never used: the only project lives on the workspace.
    local: undefined as unknown as MachineTools,
    emit: () => {},
  })
  const services = new LoomServices({
    database,
    queryFn: query,
    host,
    atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
    machines,
    hosts,
    coder,
  })
  const handlers = services.handlers()
  // Created in beforeAll: a skipped suite's body still runs, and the variables are unset then.
  let temporaryHost: Host
  let tools: MachineTools
  let project: Project | null = null
  let job: Job | null = null

  beforeAll(async () => {
    temporaryHost = hosts.add({ workspace: workspace!, agent })
    tools = await machines.tools(temporaryHost.id)
  }, 60_000)

  afterAll(async () => {
    try {
      if (job) await handlers['jobs.remove'](job.id)
      if (project) await handlers['projects.remove'](project.id)
      if (temporaryHost) hosts.remove(temporaryHost.id)
    } catch (error) {
      console.warn('Cleanup of the temporary host failed:', error)
    }
    services.shutdown()
    machines.closeAll()
  }, 60_000)

  const waitForIdle = async (jobId: string) => {
    for (let i = 0; i < 600; i++) {
      const current = services.jobs.get(jobId)
      if (current && (current.status === 'idle' || current.status === 'failed')) return current
      await sleep(250)
    }
    throw new Error('Job did not finish')
  }

  it('has a ready Coder login and a running workspace', async () => {
    const status = await coder.status()
    expect(status.state).toBe('ready')
    const found = (await coder.workspaces()).find((item) => item.workspace === workspace)
    expect(found?.status).toBe('running')
  })

  it('lists the folder and reads its changes through the workspace', async () => {
    const list = await tools.files.list(folder!)
    console.log(`files: ${list.files.length}`, list.truncated ? '(truncated)' : '')
    expect(list.files.length).toBeGreaterThan(0)
    const changes = await tools.worktrees.projectChanges(folder!)
    console.log(`changes: ${changes.length}`)
    expect(Array.isArray(changes)).toBe(true)
  })

  it('finds a supported Claude Code in the workspace', async () => {
    const claude = await checkRemoteClaude(tools.machine, temporaryHost.label)
    console.log('claude:', claude)
    expect(claude.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('runs a job in the folder and leaves no pid file behind', async () => {
    project = await handlers['projects.add']({ hostId: temporaryHost.id, path: folder! })
    expect(project?.hostId).toBe(temporaryHost.id)
    const created = await handlers['jobs.create']({
      projectId: project!.id,
      kind: 'chat',
      prompt: 'Run `pwd` with your Bash tool, then reply with only its output.',
    })
    job = created
    const finished = await waitForIdle(created.id)
    const transcript = await handlers['jobs.transcript'](created.id)
    const reply = transcript.filter((entry) => entry.item.kind === 'assistant').at(-1)?.item
    console.log('cost:', finished.costUsd, 'reply:', reply)
    expect(finished.status).toBe('idle')
    expect(reply && 'text' in reply ? reply.text : '').toContain(folder!)

    await killStale(tools.machine, created.id)
    const home = await tools.machine.homeDir()
    expect(await tools.machine.stat(tools.machine.path.join(home, '.loom', 'run', `${created.id}.pid`))).toBeNull()
  })

  it('runs the real launcher: the pid file exists while it runs and is gone after it exits', async () => {
    const machine = tools.machine as ProcessMachine
    const home = await machine.homeDir()
    const jobId = `smoke-launcher-${Date.now()}`
    const pidPath = machine.path.join(home, '.loom', 'run', `${jobId}.pid`)
    const child = machine.spawn('bash', ['-lc', launcherScript(jobId, 'sleep'), 'claude', '4'], { env: {} })
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    try {
      let appeared = false
      for (let i = 0; i < 40 && !appeared; i++) {
        appeared = (await machine.stat(pidPath)) !== null
        if (!appeared) await sleep(100)
      }
      expect(appeared).toBe(true)
      await exited
      expect(await machine.stat(pidPath)).toBeNull()
    } finally {
      child.kill('SIGTERM')
      await killStale(machine, jobId)
    }
  }, 30_000)
})
