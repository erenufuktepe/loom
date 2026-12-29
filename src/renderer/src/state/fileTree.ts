import { fileName } from './editors'

export interface Folder {
  /** Its path from the root, '' for the root itself. */
  path: string
  /** What its row says: several names when each folder on the way holds only the next one. */
  label: string
  folders: Folder[]
  files: string[]
}

export type TreeRow =
  | { kind: 'folder'; path: string; label: string; depth: number; open: boolean }
  | { kind: 'file'; path: string; depth: number }
  | { kind: 'more'; path: string; count: number; depth: number }

/** Folders with this many files show the first ones only; the filter finds the rest. */
const MAX_IN_FOLDER = 300
/** `part-2` before `part-10`; far quicker over thousands of names than localeCompare. */
const byName = new Intl.Collator(undefined, { numeric: true })

export function fileTree(files: string[]): Folder {
  const root: Folder = { path: '', label: '', folders: [], files: [] }
  const byPath = new Map([['', root]])
  const folderOf = (path: string): Folder => {
    const known = byPath.get(path)
    if (known) return known
    const { name, folder } = fileName(path)
    const made: Folder = { path, label: name, folders: [], files: [] }
    byPath.set(path, made)
    folderOf(folder).folders.push(made)
    return made
  }
  for (const file of files) folderOf(fileName(file).folder).files.push(file)
  return joined(root)
}

/** Joins folders that hold nothing but one folder, so `src/main/java` is one row and one click. */
function joined(folder: Folder): Folder {
  const folders = folder.folders
    .map((child) => {
      let deepest = child
      let label = child.label
      while (deepest.files.length === 0 && deepest.folders.length === 1) {
        deepest = deepest.folders[0]!
        label += `/${deepest.label}`
      }
      return joined({ ...deepest, label })
    })
    .sort((a, b) => byName.compare(a.label, b.label))
  return { ...folder, folders, files: [...folder.files].sort(byName.compare) }
}

/** The rows that show with `open` folders unfolded: folders first, then files. */
export function treeRows(folder: Folder, open: ReadonlySet<string>, depth = 0): TreeRow[] {
  const rows: TreeRow[] = []
  for (const child of folder.folders) {
    const isOpen = open.has(child.path)
    rows.push({ kind: 'folder', path: child.path, label: child.label, depth, open: isOpen })
    if (isOpen) rows.push(...treeRows(child, open, depth + 1))
  }
  for (const path of folder.files.slice(0, MAX_IN_FOLDER)) rows.push({ kind: 'file', path, depth })
  const more = folder.files.length - MAX_IN_FOLDER
  if (more > 0) rows.push({ kind: 'more', path: folder.path, count: more, depth })
  return rows
}

/** Every folder on the way to a file. */
export function foldersOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/**
 * The files for what's typed, best first. Every word has to be in the path, the ones in the file's name count most;
 * `state/sto` matches part by part, and initials (`jw` for JobWorkspace) find a name too.
 */
export function findFiles(files: string[], query: string, limit = 200): { shown: string[]; more: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found: { path: string; rank: number }[] = []
  for (const path of files) {
    const rank = rankOf(path, words)
    if (rank !== null) found.push({ path, rank })
  }
  found.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || byName.compare(a.path, b.path))
  return { shown: found.slice(0, limit).map(({ path }) => path), more: Math.max(0, found.length - limit) }
}

function rankOf(path: string, words: string[]): number | null {
  const { name } = fileName(path)
  const lower = path.toLowerCase()
  let total = 0
  for (const word of words) {
    const rank = wordRank(name, lower, word)
    if (rank === null) return null
    total += rank
  }
  return total
}

/** 0 the name starts with it, 1 a word in the name does, 2 it's in the name, 3 in the folders, 4 as initials. */
function wordRank(name: string, path: string, word: string): number | null {
  if (word.includes('/')) return hasParts(path, word) ? 1 : null
  const at = path.indexOf(word, path.length - name.length)
  if (at >= 0) {
    const before = at - (path.length - name.length) - 1
    return before < 0 ? 0 : /[^a-z0-9]/i.test(name[before]!) || /[A-Z]/.test(name[before + 1]!) ? 1 : 2
  }
  if (path.includes(word)) return 3
  return word.length > 1 && initials(name).includes(word) ? 4 : null
}

/** Whether the parts of `word` are in parts of the path, in the same order. */
function hasParts(path: string, word: string): boolean {
  if (path.includes(word)) return true
  const parts = path.split('/')
  let from = 0
  return word.split('/').every((wanted) => {
    const at = parts.findIndex((part, index) => index >= from && part.includes(wanted))
    from = at + 1
    return at >= 0
  })
}

/** `jwt` for JobWorkspace.tsx. */
function initials(name: string): string {
  return (name.match(/[A-Z]|(?<![A-Za-z0-9])[a-z0-9]/g) ?? []).join('').toLowerCase()
}
