import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { QueryFn, Session, SessionConfig, SessionEvent } from '../../src/main/agent/AgentSession'
import { LoomDatabase } from '../../src/main/db/LoomDatabase'
import type { Timers } from '../../src/main/jobs/JobManager'

export function memoryDatabase(): LoomDatabase {
  return new LoomDatabase(':memory:')
}

/** A session that records what it was told and lets the test play the CLI's part. */
export class FakeSession implements Session {
  readonly sent: string[] = []
  interrupted = 0
  closed = false

  constructor(
    readonly config: SessionConfig,
    private readonly onEvent: (event: SessionEvent) => void,
  ) {}

  send(text: string): void {
    this.sent.push(text)
  }

  interrupt(): Promise<void> {
    this.interrupted++
    return Promise.resolve()
  }

  close(): void {
    this.closed = true
  }

  emit(event: SessionEvent): void {
    this.onEvent(event)
  }

  finishTurn(totalCostUsd = 0, isError = false): void {
    this.emit({ type: 'turn-end', totalCostUsd, isError })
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
}

/**
 * Stands in for the SDK's query(): yields the given messages, then ends.
 * Only the Query methods Loom calls are implemented.
 */
export function fakeQuery(
  script: { messages?: SDKMessage[]; account?: Awaited<ReturnType<Query['accountInfo']>>; commands?: Awaited<ReturnType<Query['supportedCommands']>> } = {},
): { queryFn: QueryFn; calls: FakeQueryCall[] } {
  const calls: FakeQueryCall[] = []
  const queryFn = ((params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => {
    const call: FakeQueryCall = { ...params, closed: false }
    calls.push(call)
    async function* stream() {
      for (const message of script.messages ?? []) yield message
    }
    return Object.assign(stream(), {
      interrupt: () => Promise.resolve(undefined),
      close: () => {
        call.closed = true
      },
      accountInfo: () => Promise.resolve(script.account ?? {}),
      supportedCommands: () => Promise.resolve(script.commands ?? []),
    }) as unknown as Query
  }) as QueryFn
  return { queryFn, calls }
}
