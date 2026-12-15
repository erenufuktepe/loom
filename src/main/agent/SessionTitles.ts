import { getSessionInfo, renameSession } from '@anthropic-ai/claude-agent-sdk'
import type { Job } from '@shared/models'
import type { Machine } from '../machines/Machine'

/** A title Claude Code holds for a session: one the user set with /rename (`user`), or its own AI title (`ai`). */
export interface SessionTitle {
  title: string
  source: 'ai' | 'user'
}

/** Where the job's session runs: its folder, and the workspace it is on (null for this computer). */
export interface TitleContext {
  cwd: string
  machine: Machine | null
}

/** The SDK's session functions, swappable in tests. */
export interface SessionSdk {
  getSessionInfo: typeof getSessionInfo
  renameSession: typeof renameSession
}

/** Transcripts above this size are read from their end only. */
const WHOLE_READ_LIMIT = 4 * 1024 * 1024
/** How much of a large transcript's end is read; Claude Code keeps its latest titles there. */
const TAIL_BYTES = 1024 * 1024
/** Claude Code's longest project folder name before it shortens it with a hash. */
const MAX_FOLDER_NAME = 200

/**
 * Reads Claude Code's title for a job's session, on this computer through the SDK and on a workspace from the
 * session's transcript file there. Any failure reads as no title: titles are a nicety, never an error.
 */
export class SessionTitles {
  constructor(private readonly sdk: SessionSdk = { getSessionInfo, renameSession }) {}

  async read(job: Job, context: TitleContext): Promise<SessionTitle | null> {
    if (!job.sessionId) return null
    try {
      return context.machine
        ? await this.readRemote(job.sessionId, context.cwd, context.machine)
        : await this.readLocal(job.sessionId, context.cwd)
    } catch {
      return null
    }
  }

  /** Names a local session in Claude Code too, so `claude --resume` lists it by that name. */
  async rename(sessionId: string, title: string, cwd: string): Promise<void> {
    await this.sdk.renameSession(sessionId, title, { dir: cwd })
  }

  /**
   * The SDK's `customTitle` is the /rename title, else the AI title: it can't tell the two apart, so it counts as
   * Claude Code's (`ai`), which a later title may replace. Its `summary` falls back to prompts, which are no title.
   */
  private async readLocal(sessionId: string, cwd: string): Promise<SessionTitle | null> {
    const info = await this.sdk.getSessionInfo(sessionId, { dir: cwd })
    const title = info?.customTitle?.trim()
    if (!title || title === info?.firstPrompt?.trim()) return null
    return { title, source: 'ai' }
  }

  private async readRemote(sessionId: string, cwd: string, machine: Machine): Promise<SessionTitle | null> {
    const home = await machine.homeDir()
    const file = machine.path.join(home, '.claude', 'projects', projectFolderName(cwd), `${sessionId}.jsonl`)
    const info = await machine.stat(file)
    if (!info || info.isDirectory) return null
    const text =
      info.size > WHOLE_READ_LIMIT
        ? await machine.exec('tail', ['-c', String(TAIL_BYTES), file])
        : (await machine.readFile(file)).toString('utf8')
    const { customTitle, aiTitle } = transcriptTitles(text)
    if (customTitle) return { title: customTitle, source: 'user' }
    if (aiTitle) return { title: aiTitle, source: 'ai' }
    return null
  }
}

/**
 * The last `custom-title` and `ai-title` lines of a transcript, as Claude Code writes them:
 * `{"type":"custom-title","customTitle":"…"}` and `{"type":"ai-title","aiTitle":"…"}`. Later lines win; a cut-off
 * first line (from reading only the end) doesn't parse and is skipped.
 */
export function transcriptTitles(text: string): { customTitle?: string; aiTitle?: string } {
  const found: { customTitle?: string; aiTitle?: string } = {}
  for (const line of text.split('\n')) {
    if (!line.includes('"customTitle"') && !line.includes('"aiTitle"')) continue
    let entry: unknown
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof entry !== 'object' || entry === null) continue
    const { type, customTitle, aiTitle } = entry as Record<string, unknown>
    if (type === 'custom-title' && typeof customTitle === 'string' && customTitle.trim()) found.customTitle = customTitle.trim()
    if (type === 'ai-title' && typeof aiTitle === 'string' && aiTitle.trim()) found.aiTitle = aiTitle.trim()
  }
  return found
}

/**
 * The folder under `~/.claude/projects` Claude Code keeps a project's sessions in, named as Claude Code names it:
 * every character but ASCII letters and digits becomes `-`, and a name over 200 characters is cut to 200 and followed
 * by `-` and a hash of the whole path.
 */
export function projectFolderName(cwd: string): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length <= MAX_FOLDER_NAME) return name
  return `${name.slice(0, MAX_FOLDER_NAME)}-${Math.abs(stringHash(cwd)).toString(36)}`
}

/** Claude Code's 32-bit string hash (Java's `String.hashCode`). */
function stringHash(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0
  return hash
}
