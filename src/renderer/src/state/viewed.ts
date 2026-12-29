import { create } from 'zustand'
import type { FileChange } from '@shared/models'
import { readStored, writeStored } from './storage'

const STORED_KEY = 'loom.viewed'
const MAX_FOLDERS = 50

/** The changes ticked as viewed in one folder: path to the `changeId` they had then. */
export type Marks = Record<string, string>

export const NO_MARKS: Marks = {}

const ids = new WeakMap<FileChange, string>()

/** Changes whenever the file's diff does (FNV-1a), so a tick given to an earlier version no longer counts. */
export function changeId(file: FileChange): string {
  const known = ids.get(file)
  if (known) return known
  let hash = 0x811c9dc5
  const text = `${file.status} ${file.oldPath ?? ''}\n${file.patch}`
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  const id = `${(hash >>> 0).toString(36)}.${file.additions}.${file.deletions}`
  ids.set(file, id)
  return id
}

export function isViewed(marks: Marks, file: FileChange): boolean {
  return marks[file.path] === changeId(file)
}

/** `marks` with `file` ticked or not; ticks of files no longer in the list go. */
export function withMark(marks: Marks, files: FileChange[], file: FileChange, on: boolean): Marks {
  const kept = files.filter((other) => (other.path === file.path ? on : isViewed(marks, other)))
  return Object.fromEntries(kept.map((other) => [other.path, changeId(other)]))
}

interface ViewedState {
  /** By `compareKey`, the one used last at the end. */
  folders: Record<string, Marks>
  mark(key: string, files: FileChange[], file: FileChange, on: boolean): void
}

export const useViewed = create<ViewedState>()((set, get) => ({
  folders: readFolders(readStored(STORED_KEY)),
  mark(key, files, file, on) {
    const { [key]: marks = NO_MARKS, ...others } = get().folders
    const next = withMark(marks, files, file, on)
    const entries = Object.entries(others)
    if (Object.keys(next).length > 0) entries.push([key, next])
    const folders = Object.fromEntries(entries.slice(-MAX_FOLDERS))
    writeStored(STORED_KEY, JSON.stringify(folders))
    set({ folders })
  },
}))

export function readFolders(stored: string | null): Record<string, Marks> {
  try {
    const value: unknown = JSON.parse(stored ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Marks>) : {}
  } catch {
    return {}
  }
}
