import type { FileChange } from '@shared/models'

export const MAX_PATCH_CHARS = 200_000

/** Splits `git diff` output into one entry per file. */
export class DiffParser {
  parse(diff: string): FileChange[] {
    return diff
      .split(/^(?=diff --git )/m)
      .filter((chunk) => chunk.startsWith('diff --git '))
      .map((chunk) => this.file(chunk))
  }

  /** A file git doesn't track yet, shown as fully added. */
  untracked(path: string, content: Buffer | null): FileChange {
    if (content === null || content.includes(0)) {
      return { path, oldPath: null, status: 'added', additions: 0, deletions: 0, binary: true, patch: '', truncated: false }
    }
    const lines = content.toString('utf8').split('\n')
    if (lines.at(-1) === '') lines.pop()
    const patch = [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n')
    return { path, oldPath: null, status: 'added', additions: lines.length, deletions: 0, binary: false, ...cap(patch) }
  }

  private file(chunk: string): FileChange {
    const lines = chunk.replace(/\n$/, '').split('\n')
    const header = lines[0]!
    let oldPath = unquote(lines.find((l) => l.startsWith('--- '))?.slice(4) ?? '')
    let path = unquote(lines.find((l) => l.startsWith('+++ '))?.slice(4) ?? '')
    const renameFrom = lines.find((l) => l.startsWith('rename from '))?.slice('rename from '.length)
    const renameTo = lines.find((l) => l.startsWith('rename to '))?.slice('rename to '.length)

    let status: FileChange['status'] = 'modified'
    if (lines.some((l) => l.startsWith('new file mode'))) status = 'added'
    else if (lines.some((l) => l.startsWith('deleted file mode'))) status = 'deleted'
    else if (renameFrom !== undefined) status = 'renamed'

    oldPath = renameFrom === undefined ? stripPrefix(oldPath) : unquote(renameFrom)
    path = renameTo === undefined ? stripPrefix(path) : unquote(renameTo)
    if (!path || path === '/dev/null') path = status === 'deleted' ? oldPath : pathFromHeader(header)
    if (!oldPath || oldPath === '/dev/null') oldPath = path

    const hunkStart = lines.findIndex((l) => l.startsWith('@@'))
    const body = hunkStart < 0 ? [] : lines.slice(hunkStart)
    const binary = lines.some((l) => l.startsWith('Binary files ') || l === 'GIT binary patch')
    return {
      path,
      oldPath: status === 'renamed' ? oldPath : null,
      status,
      additions: body.filter((l) => l.startsWith('+')).length,
      deletions: body.filter((l) => l.startsWith('-')).length,
      binary,
      ...cap(hunkStart < 0 ? '' : lines.slice(hunkStart).join('\n')),
    }
  }
}

function cap(patch: string): { patch: string; truncated: boolean } {
  if (patch.length <= MAX_PATCH_CHARS) return { patch, truncated: false }
  return { patch: patch.slice(0, patch.lastIndexOf('\n', MAX_PATCH_CHARS)), truncated: true }
}

function stripPrefix(path: string): string {
  return path.replace(/^[ab]\//, '')
}

/** git quotes paths with unusual characters: "a/sp\303\251cial". */
function unquote(path: string): string {
  if (!path.startsWith('"')) return path.replace(/\t$/, '')
  const bytes: number[] = []
  const inner = path.slice(1, path.lastIndexOf('"'))
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i]!
    if (char !== '\\') {
      bytes.push(...Buffer.from(char))
      continue
    }
    const next = inner[++i]!
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(inner.slice(i, i + 3), 8))
      i += 2
    } else {
      bytes.push(({ n: 10, t: 9, '"': 34, '\\': 92 } as Record<string, number>)[next] ?? next.charCodeAt(0))
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

/** The path of a file without ---/+++ lines (binary, empty or mode change): the header names it twice, "a/P b/P". */
function pathFromHeader(header: string): string {
  const names = header.slice('diff --git '.length)
  return stripPrefix(unquote(names.slice(0, (names.length - 1) / 2)))
}
