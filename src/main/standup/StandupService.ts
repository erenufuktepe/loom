import type { StandupActivity, StandupSession } from '@shared/models'
import { standupSince } from '@shared/standup'
import type { GitHubService } from '../github/GitHubService'
import type { HostStore } from '../machines/HostStore'
import type { Machine } from '../machines/Machine'
import { WorkspaceStoppedError, type MachineRegistry } from '../machines/MachineRegistry'
import { digestTranscript } from './transcriptDigest'

/** Transcripts above this size are read from their end only. */
const WHOLE_READ_LIMIT = 4 * 1024 * 1024
const TAIL_BYTES = 2 * 1024 * 1024
/** A workspace that takes longer than this is skipped, so it can't hold up the rest. */
const MACHINE_TIMEOUT_MS = 60_000
/** Starts each file's output in `REMOTE_SCRIPT`. */
const RECORD = '\x1e'

/**
 * Run on a workspace with the projects folder and the window in minutes: prints each transcript touched in the window
 * as RECORD + path + newline + its lines without tool calls, tool results or thinking (the bulk of a transcript),
 * cut to the last TAIL_BYTES. One command instead of a listing, a stat and a download per file over SFTP.
 */
const REMOTE_SCRIPT = `[ -d "$1" ] || exit 0
find "$1" -mindepth 2 -maxdepth 2 -name '*.jsonl' -mmin "-$2" 2>/dev/null | while IFS= read -r f; do
  printf '\\036%s\\n' "$f"
  grep -v -e '"type":"tool_result"' -e '"type":"tool_use"' -e '"type":"thinking"' "$f" | tail -c ${TAIL_BYTES}
done
exit 0`

export interface StandupDeps {
  machines: Pick<MachineRegistry, 'tools'>
  hosts: Pick<HostStore, 'list'>
  github: Pick<GitHubService, 'activity'>
  now?: () => number
  /** Session folders left out of the list: the standup's own. */
  skipFolders?: string[]
}

/** A transcript's session id and text. */
interface Transcript {
  sessionId: string
  text: string
}

/**
 * Gathers what the user did since the last working day began: Claude Code sessions on this computer and on every
 * running workspace, plus PRs. Workspaces go through `MachineRegistry.tools`, which never connects to (or starts) one
 * that isn't running. The written standup comes from the user's `/scrum:daily` skill, not from here.
 */
export class StandupService {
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
    return {
      since,
      sessions: results
        .flatMap((result) => result.sessions ?? [])
        .filter((session) => !(this.deps.skipFolders ?? []).includes(session.folder))
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt),
      pullRequests: github.pullRequests,
      githubNote: github.note,
      skipped: results.flatMap((result) => (result.skipped ? [result.skipped] : [])),
    }
  }

  private async sessionsOn(machine: Machine, label: string | null, since: number, now: number): Promise<StandupSession[]> {
    const dir = machine.path.join(await machine.homeDir(), '.claude', 'projects')
    const transcripts =
      machine.hostId === null ? await localTranscripts(machine, dir, since) : await remoteTranscripts(machine, dir, since, now)
    return transcripts.flatMap(({ sessionId, text }) => {
      const digest = digestTranscript(text, since)
      return digest ? [{ hostId: machine.hostId, hostLabel: label, sessionId, ...digest }] : []
    })
  }
}

/**
 * This computer: walk the projects folder (no `find` on Windows), top-level files of each folder only (subfolders
 * hold subagent transcripts). A file deleted or locked since it was listed is left out, not the whole machine.
 */
async function localTranscripts(machine: Machine, dir: string, since: number): Promise<Transcript[]> {
  const folders = await machine.readdir(dir).catch(() => [])
  const found: Transcript[] = []
  for (const folder of folders) {
    if (folder.kind !== 'dir') continue
    const folderPath = machine.path.join(dir, folder.name)
    for (const entry of await machine.readdir(folderPath).catch(() => [])) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
      const file = machine.path.join(folderPath, entry.name)
      const info = await machine.stat(file).catch(() => null)
      if (!info || info.mtimeMs < since) continue
      const text = await machine
        .readFile(file)
        .then((bytes) => (info.size > WHOLE_READ_LIMIT ? bytes.subarray(-TAIL_BYTES) : bytes).toString('utf8'))
        .catch(() => null)
      if (text !== null) found.push({ sessionId: entry.name.slice(0, -'.jsonl'.length), text })
    }
  }
  return found
}

/** A workspace: `REMOTE_SCRIPT` lists and filters every transcript in one command. */
async function remoteTranscripts(machine: Machine, dir: string, since: number, now: number): Promise<Transcript[]> {
  const minutes = Math.ceil((now - since) / 60_000)
  const output = await machine.exec('sh', ['-c', REMOTE_SCRIPT, 'sh', dir, String(minutes)])
  return output
    .split(RECORD)
    .slice(1)
    .map((record) => {
      const newline = record.indexOf('\n')
      const file = newline < 0 ? record : record.slice(0, newline)
      return { sessionId: machine.path.basename(file, '.jsonl'), text: newline < 0 ? '' : record.slice(newline + 1) }
    })
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`didn't answer in ${ms / 1000} s`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
