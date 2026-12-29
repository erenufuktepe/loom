import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll } from 'vitest'
import type { Job, LoomEvent } from '@shared/models'
import type { ServiceHost } from '../../src/main/LoomServices'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { QueryFn, Session, SessionConfig, SessionEvent } from '../../src/main/agent/AgentSession'
import { LoomDatabase } from '../../src/main/db/LoomDatabase'
import type { OutgoingImage } from '../../src/main/jobs/AttachmentStore'
import type { Timers } from '../../src/main/jobs/JobManager'

export function memoryDatabase(): LoomDatabase {
  return new LoomDatabase(':memory:')
}

/** A session that records what it was told and lets the test play the CLI's part. */
export class FakeSession implements Session {
  readonly sent: string[] = []
  /** The images of each message, in the same order as `sent`. */
  readonly images: OutgoingImage[][] = []
  readonly modes: string[] = []
  readonly models: (string | null)[] = []
  readonly efforts: (string | null)[] = []
  /** Makes setModel, setEffort and setPermissionMode fail. */
  choiceError: Error | null = null
  /** Makes setModel alone fail. */
  modelError: Error | null = null
  interrupted = 0
  closed = false

  constructor(
    readonly config: SessionConfig,
    private readonly onEvent: (event: SessionEvent) => void,
  ) {}

  send(text: string, images: OutgoingImage[] = []): void {
    this.sent.push(text)
    this.images.push(images)
  }

  interrupt(): Promise<void> {
    this.interrupted++
    return Promise.resolve()
  }

  setPermissionMode(mode: string): Promise<void> {
    if (this.choiceError) return Promise.reject(this.choiceError)
    this.modes.push(mode)
    return Promise.resolve()
  }

  setModel(model: string | null): Promise<void> {
    if (this.choiceError ?? this.modelError) return Promise.reject(this.choiceError ?? this.modelError)
    this.models.push(model)
    return Promise.resolve()
  }

  setEffort(effort: string | null): Promise<void> {
    if (this.choiceError) return Promise.reject(this.choiceError)
    this.efforts.push(effort)
    return Promise.resolve()
  }

  close(): void {
    this.closed = true
  }

  emit(event: SessionEvent): void {
    this.onEvent(event)
  }

  finishTurn(totalCostUsd = 0, isError = false, followUp = false): void {
    this.emit({ type: 'turn-end', totalCostUsd, isError, ...(followUp ? { followUp } : {}) })
  }
}

export class FakeSessions {
  readonly all: FakeSession[] = []

  readonly factory = (config: SessionConfig, onEvent: (event: SessionEvent) => void): Session => {
    const session = new FakeSession(config, onEvent)
    this.all.push(session)
    return session
  }

  last(): FakeSession {
    const session = this.all.at(-1)
    if (!session) throw new Error('No session was created')
    return session
  }
}

/** Timers the test fires by hand. */
export class ManualTimers implements Timers {
  private next = 0
  readonly pending = new Map<number, () => void>()

  set(callback: () => void, _ms: number): unknown {
    const id = ++this.next
    this.pending.set(id, callback)
    return id
  }

  clear(handle: unknown): void {
    this.pending.delete(handle as number)
  }

  fireAll(): void {
    const callbacks = [...this.pending.values()]
    this.pending.clear()
    for (const callback of callbacks) callback()
  }
}

export interface FakeQueryCall {
  prompt: string | AsyncIterable<SDKUserMessage>
  options?: Options
  closed: boolean
  /** Modes passed to setPermissionMode, in order. */
  modes: string[]
  /** Models passed to setModel, in order. */
  models: (string | undefined)[]
  /** Settings passed to applyFlagSettings, in order. */
  flagSettings: Record<string, unknown>[]
  /** How many times mcpServerStatus was asked. */
  mcpChecks?: number
}

/**
 * Stands in for the SDK's query(): yields the given messages, then ends.
 * Only the Query methods Loom calls are implemented.
 */
export function fakeQuery(
  script: {
    messages?: SDKMessage[]
    account?: Awaited<ReturnType<Query['accountInfo']>>
    commands?: Awaited<ReturnType<Query['supportedCommands']>>
    models?: Awaited<ReturnType<Query['supportedModels']>>
    /** Makes supportedModels reject, as a Claude Code too old to list models would. */
    modelsError?: Error
    /** What each mcpServerStatus() call answers, in turn; the last one repeats. None: no servers. */
    mcpStatus?: Awaited<ReturnType<Query['mcpServerStatus']>>[]
  } = {},
): { queryFn: QueryFn; calls: FakeQueryCall[] } {
  const calls: FakeQueryCall[] = []
  const queryFn = ((params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => {
    const call: FakeQueryCall = { ...params, closed: false, modes: [], models: [], flagSettings: [] }
    calls.push(call)
    async function* stream() {
      for (const message of script.messages ?? []) yield message
    }
    return Object.assign(stream(), {
      interrupt: () => Promise.resolve(undefined),
      setPermissionMode: (mode: string) => {
        call.modes.push(mode)
        return Promise.resolve(undefined)
      },
      setModel: (model?: string) => {
        call.models.push(model)
        return Promise.resolve(undefined)
      },
      applyFlagSettings: (settings: Record<string, unknown>) => {
        call.flagSettings.push(settings)
        return Promise.resolve(undefined)
      },
      close: () => {
        call.closed = true
      },
      accountInfo: () => Promise.resolve(script.account ?? {}),
      supportedCommands: () => Promise.resolve(script.commands ?? []),
      mcpServerStatus: () => {
        const answers = script.mcpStatus ?? [[]]
        call.mcpChecks = (call.mcpChecks ?? 0) + 1
        return Promise.resolve(answers[Math.min(call.mcpChecks - 1, answers.length - 1)])
      },
      supportedModels: () => (script.modelsError ? Promise.reject(script.modelsError) : Promise.resolve(script.models ?? [])),
    }) as unknown as Query
  }) as QueryFn
  return { queryFn, calls }
}

/** Plays Atlassian's MCP server: answers tool calls from a script and records them. */
export class FakeToolCaller {
  readonly calls: { name: string; args: Record<string, unknown> }[] = []
  connected = false
  closed = 0
  connectError: Error | null = null
  readonly responses = new Map<string, unknown>()

  connect(_options: { interactive: boolean }): Promise<void> {
    if (this.connectError) return Promise.reject(this.connectError)
    this.connected = true
    return Promise.resolve()
  }

  callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ name, args })
    const response = this.responses.get(name)
    return response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
  }

  close(): Promise<void> {
    this.closed++
    this.connected = false
    return Promise.resolve()
  }
}

export class FakeJiraAuth {
  signedIn = false
  hasTokens(): boolean {
    return this.signedIn
  }
  signOut(): void {
    this.signedIn = false
  }
}

/** Reversible stand-in for safeStorage, so tests can check nothing lands in plain text. */
export function xorEncryptor(options: { available?: boolean; shouldReEncrypt?: boolean } = {}) {
  const flip = (data: Buffer) => Buffer.from(data.map((byte) => byte ^ 0x5a))
  const encryptor = {
    encrypted: 0,
    isAsyncEncryptionAvailable: () => Promise.resolve(options.available ?? true),
    encryptStringAsync: (plain: string) => {
      encryptor.encrypted++
      return Promise.resolve(flip(Buffer.from(plain)))
    },
    decryptStringAsync: (data: Buffer) =>
      Promise.resolve({ result: flip(data).toString(), shouldReEncrypt: options.shouldReEncrypt ?? false }),
  }
  return encryptor
}

/** The Electron side of LoomServices, recorded. `confirmAnswer` is what the user clicks in a dialog. */
export class FakeHost implements ServiceHost {
  readonly events: LoomEvent[] = []
  readonly opened: string[] = []
  readonly external: string[] = []
  readonly questions: string[] = []
  /** Notifications shown: their text and the job a click opens. */
  readonly notified: [string, string][] = []
  confirmAnswer = false
  folder: string | null = null
  onEvent: (event: LoomEvent) => void = () => {}

  emit(event: LoomEvent): void {
    this.events.push(event)
    this.onEvent(event)
  }
  pickFolder(): Promise<string | null> {
    return Promise.resolve(this.folder)
  }
  pickFile(): Promise<string | null> {
    return Promise.resolve(null)
  }
  /** Where the save dialog is answered; null cancels it. */
  savePath: string | null = null
  readonly offeredNames: string[] = []
  pickSaveFile(_title: string, name: string): Promise<string | null> {
    this.offeredNames.push(name)
    return Promise.resolve(this.savePath)
  }
  notify(_title: string, body: string, jobId: string): void {
    this.notified.push([body, jobId])
  }
  openFolder(path: string): Promise<void> {
    this.opened.push(path)
    return Promise.resolve()
  }
  openExternal(url: string): Promise<void> {
    this.external.push(url)
    return Promise.resolve()
  }
  confirm(question: { message: string; detail: string }): Promise<boolean> {
    this.questions.push(`${question.message} ${question.detail}`)
    return Promise.resolve(this.confirmAnswer)
  }
}

const gitIdentity = ['-c', 'user.name=Loom Test', '-c', 'user.email=loom@example.invalid', '-c', 'commit.gpgsign=false']

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', [...gitIdentity, ...args], { cwd, encoding: 'utf8', windowsHide: true })

/** One finished repository per set of files, copied for each test: git takes five processes to make one. */
const templates = new Map<string, string>()
afterAll(() => {
  for (const path of templates.values()) rmSync(path, { recursive: true, force: true, maxRetries: 5 })
})

function templateRepo(files: Record<string, string>): string {
  const key = JSON.stringify(files)
  const made = templates.get(key)
  if (made) return made
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'loom-template-')))
  templates.set(key, path)
  // No template: its sample hooks are most of what a copy would copy.
  git(path, 'init', '-q', '-b', 'main', '--template=')
  // Byte-for-byte files whatever the machine's line-ending setting.
  git(path, 'config', 'core.autocrlf', 'false')
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), content)
  }
  git(path, 'add', '-A')
  git(path, 'commit', '-q', '-m', 'first')
  return path
}

/** A temp git repository on `main` with one commit, for worktree tests. */
export function tempRepo(files: Record<string, string> = { 'README.md': 'hello\n' }): {
  path: string
  git: (...args: string[]) => string
  cleanup: () => void
} {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'loom-repo-')))
  cpSync(templateRepo(files), path, { recursive: true })
  return {
    path,
    git: (...args) => git(path, ...args),
    cleanup: () => rmSync(path, { recursive: true, force: true, maxRetries: 5 }),
  }
}

/** A job with every field filled in; `patch` sets the ones a test cares about. */
export function fakeJob(id: string, patch: Partial<Job> = {}): Job {
  return {
    id,
    projectId: 'p',
    title: id,
    titleSource: 'auto',
    kind: 'chat',
    skill: null,
    jiraKey: null,
    worktree: null,
    sessionId: null,
    status: 'idle',
    costUsd: 0,
    turnStartedAt: null,
    lastOutcome: null,
    unread: false,
    model: null,
    effort: null,
    mode: 'auto',
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}
