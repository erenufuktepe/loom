import type { FileChange } from '@shared/models'
import { fileName } from './editors'

export const STATUS_WORD: Record<FileChange['status'], string> = {
  added: 'New',
  modified: 'Edited',
  deleted: 'Deleted',
  renamed: 'Renamed',
}

export function changeTotals(files: FileChange[]): { additions: number; deletions: number } {
  return files.reduce(
    (sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }),
    { additions: 0, deletions: 0 },
  )
}

/** How many digits the longest count of each side has, so the counts of all rows line up. */
export function countWidths(files: FileChange[]): { additions: number; deletions: number } {
  const digits = (count: number) => (count > 0 ? String(count).length + 1 : 0)
  return {
    additions: Math.max(0, ...files.map((file) => digits(file.additions))),
    deletions: Math.max(0, ...files.map((file) => digits(file.deletions))),
  }
}

/**
 * Each path's folder in two parts: `tail` is what always shows, `head` gives way when there's no room. The tail is the
 * last folder, or as much more as it takes to tell files with the same name apart.
 */
export function folderLabels(paths: string[]): Map<string, { head: string; tail: string }> {
  const byName = new Map<string, string[]>()
  for (const path of paths) {
    const { name } = fileName(path)
    byName.set(name, [...(byName.get(name) ?? []), path])
  }
  const labels = new Map<string, { head: string; tail: string }>()
  for (const same of byName.values()) {
    const folders = same.map((path) => fileName(path).folder.split('/'))
    const longest = Math.max(...folders.map((parts) => parts.length))
    let length = 1
    const tails = () => folders.map((parts) => parts.slice(-length).join('/'))
    while (length < longest && new Set(tails()).size < same.length) length++
    same.forEach((path, index) => {
      const parts = folders[index]!
      const head = parts.slice(0, -length).join('/')
      const tail = parts.slice(-length).join('/')
      labels.set(path, { head, tail: head ? `/${tail}` : tail })
    })
  }
  return labels
}

/** Where a renamed file was, as short as it can be said: only its old name when it stayed in its folder. */
export function movedFrom(file: Pick<FileChange, 'path' | 'oldPath'>): string | null {
  if (!file.oldPath) return null
  const before = fileName(file.oldPath)
  return before.folder === fileName(file.path).folder ? before.name : file.oldPath
}

/** The file `step` places on from `path`; null past either end. A file no longer listed counts as before the first. */
export function fileAt(files: FileChange[], path: string | null, step: 1 | -1): FileChange | null {
  return files[files.findIndex((file) => file.path === path) + step] ?? null
}

/** The next file still to look at after `path`, going round to the top; null when that was the last one. */
export function nextToView(files: FileChange[], path: string | null, viewed: (file: FileChange) => boolean): FileChange | null {
  const at = files.findIndex((file) => file.path === path) + 1
  return [...files.slice(at), ...files.slice(0, at)].find((file) => file.path !== path && !viewed(file)) ?? null
}
