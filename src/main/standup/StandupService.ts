import type { StandupActivity, StandupDraft, StandupSession } from '@shared/models'
import { DEFAULT_STANDUP_STYLE, standupSince } from '@shared/standup'
import type { GitHubService } from '../github/GitHubService'
import type { HostStore } from '../machines/HostStore'
import type { Machine } from '../machines/Machine'
import { WorkspaceStoppedError, type MachineRegistry } from '../machines/MachineRegistry'
import type { SettingsStore } from '../settings/SettingsStore'
import { digestTranscript } from './transcriptDigest'
import type { StandupWriter } from './StandupWriter'

const STYLE_KEY = 'standup.style'
/** Transcripts above this size are read from their end only. */
const WHOLE_READ_LIMIT = 4 * 1024 * 1024
const TAIL_BYTES = 2 * 1024 * 1024
/** A workspace that takes longer than this is skipped, so it can't hold up the rest. */
const MACHINE_TIMEOUT_MS = 20_000
/** A draft is written from a gathering at most this old; older ones are gathered again. */
const FRESH_MS = 5 * 60_000

export interface StandupDeps {
  machines: Pick<MachineRegistry, 'tools'>
  hosts: Pick<HostStore, 'list'>
  github: Pick<GitHubService, 'activity'>
  writer: Pick<StandupWriter, 'write'>
  settings: SettingsStore
  now?: () => number
}

/** A transcript file touched in the window: `<projects>/<folder>/<sessionId>.jsonl`. */
interface TranscriptFile {
  file: string
  sessionId: string
  size: number
}

/**
 * Gathers what the user did since the last working day began — Claude Code sessions on this computer and on every
 * running workspace, plus PRs — and writes the standup draft from the last gathering. Workspaces go through
 * `MachineRegistry.tools`, which never connects to (or starts) one that isn't running.
 */
export class StandupService {
  private last: { activity: StandupActivity; at: number } | null = null
  private readonly now: () => number

  constructor(private readonly deps: StandupDeps) {
    this.now = deps.now ?? Date.now
  }

  async activity(): Promise<StandupActivity> {
    const now = this.now()
    const since = standupSince(new Date(now)).getTime()
    const machines = [
      { hostId: null, label: null },
      ...this.deps.hosts.list().map((host) => ({ hostId: host.id, label: host.label })),
    ]
    const [results, github] = await Promise.all([
      Promise.all(
        machines.map(async ({ hostId, label }) => {
          try {
            const read = this.deps.machines
              .tools(hostId)
              .then(({ machine }) => this.sessionsOn(machine, label, since, now))
            return { sessions: await (hostId === null ? read : withTimeout(read, MACHINE_TIMEOUT_MS)) }
          } catch (error) {
            const reason = error instanceof WorkspaceStoppedError ? 'stopped, not checked' : messageOf(error)
            return { skipped: { label: label ?? 'This computer', reason } }
          }
        }),
      ),
      this.deps.github.activity(new Date(since)),
    ])
    const activity: StandupActivity = {
      since,
      sessions: results.flatMap((result) => result.sessions ?? []).sort((a, b) => b.lastActiveAt - a.lastActiveAt),
      pullRequests: github.pullRequests,
      githubNote: github.note,
      skipped: results.flatMap((result) => (result.skipped ? [result.skipped] : [])),
    }
    this.last = { activity, at: now }
    return activity
  }

  async write(inProgress: string[]): Promise<StandupDraft> {
    const now = this.now()
    const last = this.last
    const fresh =
      last !== null && now - last.at < FRESH_MS && last.activity.since === standupSince(new Date(now)).getTime()
    const activity = fresh ? last.activity : await this.activity()
    return this.deps.writer.write({ activity, inProgress, style: this.style(), now: new Date(this.now()) })
  }

  style(): string {
    return this.deps.settings.get<string>(STYLE_KEY) ?? DEFAULT_STANDUP_STYLE
  }

  setStyle(text: string): void {
    if (text.trim()) this.deps.settings.set(STYLE_KEY, text)
    else this.deps.settings.delete(STYLE_KEY)
  }

  private async sessionsOn(machine: Machine, label: string | null, since: number, now: number): Promise<StandupSession[]> {
    const dir = machine.path.join(await machine.homeDir(), '.claude', 'projects')
    const files = machine.hostId === null ? await localFiles(machine, dir, since) : await remoteFiles(machine, dir, since, now)
    const sessions: StandupSession[] = []
    for (const { file, sessionId, size } of files) {
      // A transcript deleted or locked since it was listed is left out, not the whole machine.
      const text = await readTranscript(machine, file, size).catch(() => null)
      const digest = text === null ? null : digestTranscript(text, since)
      if (digest) sessions.push({ hostId: machine.hostId, hostLabel: label, sessionId, ...digest })
    }
    return sessions
  }
}

async function readTranscript(machine: Machine, file: string, size: number): Promise<string> {
  if (size <= WHOLE_READ_LIMIT) return (await machine.readFile(file)).toString('utf8')
  if (machine.hostId !== null) return machine.exec('tail', ['-c', String(TAIL_BYTES), file])
  return (await machine.readFile(file)).subarray(-TAIL_BYTES).toString('utf8')
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`didn't answer in ${ms / 1000} s`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** This computer: walk the projects folder (no `find` on Windows); top-level files of each folder only. */
async function localFiles(machine: Machine, dir: string, since: number): Promise<TranscriptFile[]> {
  const folders = await machine.readdir(dir).catch(() => [])
  const found: TranscriptFile[] = []
  for (const folder of folders) {
    if (folder.kind !== 'dir') continue
    const folderPath = machine.path.join(dir, folder.name)
    for (const entry of await machine.readdir(folderPath).catch(() => [])) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
      const file = machine.path.join(folderPath, entry.name)
      const info = await machine.stat(file)
      if (info && info.mtimeMs >= since) found.push({ file, sessionId: entry.name.slice(0, -6), size: info.size })
    }
  }
  return found
}

/** A workspace: one `find` instead of a listing per folder over SFTP; a missing folder finds nothing. */
async function remoteFiles(machine: Machine, dir: string, since: number, now: number): Promise<TranscriptFile[]> {
  const exists = await machine.stat(dir)
  if (!exists?.isDirectory) return []
  const minutes = Math.ceil((now - since) / 60_000)
  const output = await machine.exec('find', [dir, '-mindepth', '2', '-maxdepth', '2', '-name', '*.jsonl', '-mmin', `-${minutes}`])
  const found: TranscriptFile[] = []
  for (const file of output.split('\n').filter(Boolean)) {
    const info = await machine.stat(file)
    if (info) found.push({ file, sessionId: machine.path.basename(file, '.jsonl'), size: info.size })
  }
  return found
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
