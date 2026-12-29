import type { CompareScope, CompareSides, FileChange } from '@shared/models'

/** VS Code's letters for a file's state. */
export const STATUS_LETTER: Record<FileChange['status'], string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' }

/** The changed file chosen in a Changes view; `oldPath` is where a renamed file used to be. */
export interface ChangeRef {
  path: string
  oldPath: string | null
}

/** One changed file shown before and after. `text` is the after side with unsaved edits; `saved` is what's on disk. */
export type CompareFile =
  | (ChangeRef & { status: 'loading' })
  | (ChangeRef & {
      status: 'ready'
      before: string
      text: string
      saved: string
      /** Null when the file is deleted: there's nothing on disk to save to. */
      mtimeMs: number | null
      version: number
      conflict: boolean
      /** It wasn't there before. */
      added?: true
      /** Why the last save failed. */
      saveError?: string
    })
  | (ChangeRef & { status: 'unviewable'; reason: 'binary' | 'too-large' })
  | (ChangeRef & { status: 'error'; message: string })

export function compareKey(scope: CompareScope): string {
  return `${scope.kind}:${scope.id}`
}

export function toCompareFile(change: ChangeRef, sides: CompareSides, version: number): CompareFile {
  const { before, after } = sides
  for (const side of [before, after]) {
    if (side.kind === 'binary' || side.kind === 'too-large') return { ...change, status: 'unviewable', reason: side.kind }
  }
  const beforeText = before.kind === 'text' ? before.text : ''
  const afterText = after.kind === 'text' ? after.text : ''
  return {
    ...change,
    status: 'ready',
    before: beforeText,
    text: afterText,
    saved: afterText,
    mtimeMs: after.kind === 'text' ? after.mtimeMs : null,
    version,
    conflict: false,
    ...(before.kind === 'missing' && { added: true }),
  }
}

/** Whether both sides on disk read the same; line endings don't count, as the editors don't show them. */
export function isUnchanged(file: CompareFile): boolean {
  if (file.status !== 'ready' || file.text !== file.saved || file.added || file.mtimeMs === null) return false
  return file.before.replace(/\r\n/g, '\n') === file.saved.replace(/\r\n/g, '\n')
}

export function isDirty(file: CompareFile | undefined): boolean {
  return file?.status === 'ready' && file.text !== file.saved
}

/** A commit id is shortened like git does; a branch name stays whole. */
export function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
}
