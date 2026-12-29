import type { Job, PermissionRequest, Project } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'
import { lineDiff, type DiffLine } from './lineDiff'

export interface ToolField {
  label: string
  value: string
}

export type ToolBody =
  | { kind: 'command'; command: string }
  /** One diff per edit of the file. */
  | { kind: 'diff'; path: string; edits: DiffLine[][] }
  | { kind: 'file'; path: string; text: string }
  | { kind: 'markdown'; text: string }
  /** An address, a search or a path, as one line. */
  | { kind: 'line'; text: string }

/** What a tool call does, to read instead of its JSON. Everything it was given is in `body`, `note` or `fields`. */
export interface ToolView {
  body: ToolBody | null
  /** Claude's own words for it. */
  note: string | null
  fields: ToolField[]
  /** Whether Loom knows this tool; for another one the raw input is worth offering too. */
  known: boolean
}

export interface ApprovalView extends ToolView {
  question: string
  /** The button that covers later calls too: an answer for the job counts for every call of that tool. Null: no use. */
  allowAll: string | null
}

type Input = Record<string, unknown>

const SHELLS = new Set(['Bash', 'PowerShell'])

/** `root`: the job's folder; paths inside it show from there, others in full. */
export function toolView(name: string, input: unknown, root: string | null = null): ToolView {
  const given: Input = input && typeof input === 'object' ? { ...(input as Input) } : {}
  /** Takes a text out of the input, so what's left is what still has to be shown. */
  const take = (key: string): string | null => {
    const value = given[key]
    if (typeof value !== 'string') return null
    delete given[key]
    return value
  }
  const view = (body: ToolBody | null, note: string | null = null, known = true): ToolView => ({
    body,
    note,
    // What a known tool leaves off is its default; for another one a plain "No" may matter.
    fields: toFields(given, !known),
    known,
  })
  const has = (...keys: string[]) => keys.every((key) => typeof given[key] === 'string')

  if (SHELLS.has(name) && has('command')) {
    const command = take('command')!
    return view({ kind: 'command', command }, take('description'))
  }
  if (name === 'Edit' && has('file_path', 'old_string', 'new_string')) {
    const path = shownPath(take('file_path')!, root)
    return view({ kind: 'diff', path, edits: [lineDiff(take('old_string')!, take('new_string')!)] })
  }
  if (name === 'MultiEdit' && has('file_path') && isEditList(given.edits) && !given.edits.some((edit) => edit.replace_all)) {
    const edits = given.edits.map((edit) => lineDiff(edit.old_string, edit.new_string))
    delete given.edits
    return view({ kind: 'diff', path: shownPath(take('file_path')!, root), edits })
  }
  if (name === 'Write' && has('file_path', 'content')) {
    return view({ kind: 'file', path: shownPath(take('file_path')!, root), text: take('content')! })
  }
  if (name === 'NotebookEdit' && has('notebook_path', 'new_source')) {
    return view({ kind: 'file', path: shownPath(take('notebook_path')!, root), text: take('new_source')! })
  }
  if (name === 'Read' && has('file_path')) return view({ kind: 'line', text: shownPath(take('file_path')!, root) })
  if ((name === 'Grep' || name === 'Glob') && has('pattern')) return view({ kind: 'line', text: take('pattern')! })
  if (name === 'WebFetch' && has('url')) return view({ kind: 'line', text: take('url')! })
  if (name === 'WebSearch' && has('query')) return view({ kind: 'line', text: take('query')! })
  if (name === 'ExitPlanMode' && has('plan')) return view({ kind: 'markdown', text: take('plan')! })
  return view(null, null, false)
}

export function approvalView(request: PermissionRequest, root: string | null = null): ApprovalView {
  const { toolName: name, input } = request
  const view = toolView(name, input, root)
  const question = questionOf(name, view, request.title)
  const subtitle = request.description?.trim()
  return {
    ...view,
    question,
    note: view.note ?? (subtitle && subtitle !== question ? subtitle : null),
    allowAll: allowAllLabel(name),
  }
}

function allowAllLabel(name: string): string | null {
  // Each plan is a new one to read.
  if (name === 'ExitPlanMode') return null
  // Loom's own, from a general chat.
  if (name === 'Start job') return 'Allow all new jobs from this chat'
  return `Allow ${EVERY[name] ? `all ${EVERY[name]}` : 'this tool'} for this job`
}

const EVERY: Record<string, string> = {
  Bash: 'commands',
  PowerShell: 'commands',
  Edit: 'edits',
  MultiEdit: 'edits',
  Write: 'file writes',
  NotebookEdit: 'notebook edits',
  Read: 'reads',
  WebFetch: 'page fetches',
  WebSearch: 'web searches',
}

function questionOf(name: string, { body }: ToolView, title: string | undefined): string {
  if (body?.kind === 'command') return 'Run this command?'
  if (body?.kind === 'diff') return `Edit ${fileOf(body.path)}?`
  if (body?.kind === 'file') return `${name === 'Write' ? 'Write' : 'Edit'} ${fileOf(body.path)}?`
  if (name === 'ExitPlanMode') return 'Go ahead with this plan?'
  if (name === 'WebFetch') return 'Fetch this page?'
  if (name === 'WebSearch') return 'Search the web?'
  if (name === 'Read' && body?.kind === 'line') return `Read ${fileOf(body.text)}?`
  if (title?.trim()) return title.trim()
  const { label, server } = toolName(name)
  return server ? `Use “${label}” from ${server}?` : `Allow ${label}?`
}

/** The folder Claude works in, for shorter paths. */
export function jobFolder(job: Job | undefined, project: Project | null | undefined): string | null {
  return job?.worktree?.root ?? project?.path ?? null
}

/** One line for a tool call's row: what it works on, with paths from the job's folder. */
export function stepTarget(input: unknown, root: string | null): string {
  const target = toolSummary(input)
  const path = (input as Input | null)?.file_path
  return typeof path === 'string' && target === path ? shownPath(path, root) : target
}

/** A tool's name in words: `mcp__claude_ai_Gmail__search_threads` is "Search threads" from "Gmail". */
export function toolName(name: string): { label: string; server: string | null } {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!mcp) return { label: name, server: null }
  return { label: words(mcp[2]!), server: mcp[1]!.replace(/^(plugin|claude_ai)_/, '').replace(/_+/g, ' ').trim() }
}

/** `path` from `root` when it's inside it; the folder's name is the same in either case on Windows. */
export function shownPath(path: string, root: string | null): string {
  if (!root) return path
  const windows = /^[a-z]:/i.test(root)
  const plain = (value: string) => (windows ? value.replaceAll('\\', '/').toLowerCase() : value)
  const folder = plain(root).replace(/\/+$/, '')
  const inside = plain(path).startsWith(`${folder}/`)
  // A path with .. in it may lead out again, so it shows as given.
  return inside && !/(^|[\\/])\.\.([\\/]|$)/.test(path) ? path.slice(folder.length + 1) : path
}

function fileOf(path: string): string {
  return path.split(/[\\/]/).at(-1) || path
}

function isEditList(value: unknown): value is { old_string: string; new_string: string; replace_all?: unknown }[] {
  return (
    Array.isArray(value) &&
    value.every((edit) => typeof edit?.old_string === 'string' && typeof edit?.new_string === 'string')
  )
}

function toFields(input: Input, withNo: boolean): ToolField[] {
  return Object.entries(input).flatMap(([key, value]) => {
    if (value === null || value === undefined || value === '' || (value === false && !withNo)) return []
    return [{ label: words(key), value: fieldText(value) }]
  })
}

function fieldText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value) && value.every((part) => typeof part !== 'object')) return value.join(', ')
  return JSON.stringify(value, null, 2)
}

/** `cloudId`, `file_path` and `search-threads` as "Cloud id", "File path" and "Search threads". */
function words(name: string): string {
  const spaced = name.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
