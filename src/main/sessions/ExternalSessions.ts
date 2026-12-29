import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import type { ExternalSession, Project, TranscriptItem } from '@shared/models'
import { projectFolderName } from '../agent/SessionTitles'
import type { Machine } from '../machines/Machine'
import { importTranscript, summarizeSession } from './sessionTranscript'

/** The picker lists at most this many sessions, newest first. */
const MAX_SESSIONS = 50
/** A row is made from a session's first prompts; ones past this are skipped. */
const MAX_PROMPT_LINES = 60
const MAX_SKIPPED = 2000
/** A transcript over this size is brought in from its end only. */
export const IMPORT_LIMIT = 8 * 1024 * 1024
const SESSION_ID = /^[A-Za-z0-9-]+$/

/**
 * On another machine, one command gathers every session's row instead of a file read per session: the newest files'
 * modified times, their first prompts and their title lines (tool results, the bulk of a transcript, are left out).
 */
const LIST_SCRIPT = `cd "$1" 2>/dev/null || exit 0
ls -t -- *.jsonl 2>/dev/null | while IFS= read -r f; do
  case " $3 " in *" \${f%.jsonl} "*) ;; *) printf '%s\\n' "$f" ;; esac
done | head -n "$2" | while IFS= read -r f; do
  printf '\\036%s %s\\n' "\${f%.jsonl}" "$(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f")"
  grep '"type":"user"' "$f" | grep -v '"tool_result"' | head -n 60
  grep -e '"type":"ai-title"' -e '"type":"custom-title"' "$f" | tail -n 4
done
exit 0`

export interface ExternalSessionsDeps {
  /** The machine a project lives on (this computer for null); connecting is the registry's job. */
  machine(hostId: string | null): Promise<Machine>
  /** Sessions Loom's jobs already hold: Loom started them, or brought them in. */
  knownSessionIds(): Set<string>
}

type Where = Pick<Project, 'path' | 'hostId'>

/**
 * Claude Code sessions a repo has that Loom didn't start (in a terminal or an IDE), on this computer or another machine:
 * the files in `~/.claude/projects/<repo folder>`, the folder Claude Code uses for sessions started in the repo.
 */
export class ExternalSessions {
  constructor(private readonly deps: ExternalSessionsDeps) {}

  async list(project: Where): Promise<ExternalSession[]> {
    const machine = await this.deps.machine(project.hostId)
    const folder = await sessionFolder(machine, project.path)
    const known = this.deps.knownSessionIds()
    const rows = machine.hostId === null ? await listLocal(machine, folder, known) : await listRemote(machine, folder, known)
    return rows
      .filter((row) => !known.has(row.sessionId))
      .flatMap((row) => summarizeSession(row.sessionId, row.text, row.mtimeMs) ?? [])
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
  }

  /** The session's conversation; a very long one from its end, opening with a note that earlier messages are left out. */
  async transcript(project: Where, sessionId: string): Promise<TranscriptItem[]> {
    if (!SESSION_ID.test(sessionId)) throw new Error(`Not a Claude Code session id: ${sessionId}`)
    const machine = await this.deps.machine(project.hostId)
    const file = machine.path.join(await sessionFolder(machine, project.path), `${sessionId}.jsonl`)
    const info = await machine.stat(file)
    if (!info || info.isDirectory) throw new Error('That Claude Code session is gone')
    if (info.size <= IMPORT_LIMIT) return importTranscript((await machine.readFile(file)).toString('utf8'))
    const tail =
      machine.hostId === null
        ? (await machine.readFile(file)).subarray(-IMPORT_LIMIT).toString('utf8')
        : await machine.exec('tail', ['-c', String(IMPORT_LIMIT), file])
    // The first line is cut off; the parser skips it.
    return [{ kind: 'error', message: 'Earlier messages of this Claude Code chat are not shown.' }, ...importTranscript(tail)]
  }
}

interface Row {
  sessionId: string
  mtimeMs: number
  text: string
}

async function sessionFolder(machine: Machine, repo: string): Promise<string> {
  return machine.path.join(await machine.homeDir(), '.claude', 'projects', projectFolderName(repo))
}

async function listLocal(machine: Machine, folder: string, known: Set<string>): Promise<Row[]> {
  const entries = await machine.readdir(folder).catch(() => [])
  const files = await Promise.all(
    entries
      .filter((entry) => entry.kind === 'file' && entry.name.endsWith('.jsonl') && !known.has(sessionIdOf(entry.name)))
      .map(async (entry) => {
        const file = machine.path.join(folder, entry.name)
        const info = await machine.stat(file).catch(() => null)
        return info ? { file, sessionId: sessionIdOf(entry.name), mtimeMs: info.mtimeMs } : null
      }),
  )
  const newest = files
    .filter((file) => file !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, MAX_SESSIONS)
  return Promise.all(
    newest.map(async ({ file, sessionId, mtimeMs }) => ({
      sessionId,
      // A file that can't be read leaves its row out, not the list.
      mtimeMs: Math.floor(mtimeMs / 1000) * 1000,
      text: await rowLines(file).catch(() => ''),
    })),
  )
}

function sessionIdOf(fileName: string): string {
  return fileName.slice(0, -'.jsonl'.length)
}

/** The lines a row needs, picked while streaming: transcripts run to many MB each, and up to 50 are read at once. */
async function rowLines(file: string): Promise<string> {
  const kept: string[] = []
  const last: { prompt?: string; ai?: string; custom?: string } = {}
  for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    if (line.includes('"type":"ai-title"')) last.ai = line
    else if (line.includes('"type":"custom-title"')) last.custom = line
    else if (line.includes('"type":"user"') && !line.includes('"tool_result"')) {
      if (kept.length < MAX_PROMPT_LINES) kept.push(line)
      // The latest one says which branch the session is on now.
      else last.prompt = line
    }
  }
  return [...kept, ...Object.values(last)].join('\n')
}

async function listRemote(machine: Machine, folder: string, known: Set<string>): Promise<Row[]> {
  // One argument is limited to 128 KB; any left over are filtered from the rows.
  const skip = [...known].slice(-MAX_SKIPPED).join(' ')
  const output = await machine.exec('sh', ['-c', LIST_SCRIPT, 'sh', folder, String(MAX_SESSIONS), skip])
  return output
    .split('\x1e')
    .slice(1)
    .flatMap((chunk) => {
      const newline = chunk.indexOf('\n')
      const [sessionId, seconds] = chunk.slice(0, newline < 0 ? undefined : newline).split(' ')
      if (!sessionId || !seconds) return []
      return [{ sessionId, mtimeMs: Number(seconds) * 1000, text: newline < 0 ? '' : chunk.slice(newline + 1) }]
    })
}
