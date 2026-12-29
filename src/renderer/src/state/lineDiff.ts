/** One line of a small before/after view; `gap` stands for unchanged lines left out. */
export interface DiffLine {
  kind: 'same' | 'removed' | 'added' | 'gap'
  text: string
}

/** Unchanged lines kept on each side of a change. */
const CONTEXT = 2
/** Past this many pairs of lines to compare, the whole middle shows as removed, then added. */
const MAX_PAIRS = 250_000

/** What changes between two pieces of text, line by line. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = toLines(before)
  const b = toLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const same = (text: string): DiffLine => ({ kind: 'same', text })
  return withGaps([
    ...a.slice(0, start).map(same),
    ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map(same),
  ])
}

function toLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split(/\r?\n/)
  // A final line break ends the last line; it doesn't start another.
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

function middle(a: string[], b: string[]): DiffLine[] {
  const removed = (text: string): DiffLine => ({ kind: 'removed', text })
  const added = (text: string): DiffLine => ({ kind: 'added', text })
  if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_PAIRS) return [...a.map(removed), ...b.map(added)]
  // common[i][j]: the most lines a from i and b from j have in common, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
    }
  }
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i++]! })
      j++
    } else if (i < a.length && (j === b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) lines.push(removed(a[i++]!))
    else lines.push(added(b[j++]!))
  }
  return lines
}

function withGaps(lines: DiffLine[]): DiffLine[] {
  const changed = (index: number) => lines[index] !== undefined && lines[index].kind !== 'same'
  const near = (index: number) => {
    for (let by = -CONTEXT; by <= CONTEXT; by++) if (changed(index + by)) return true
    return false
  }
  const kept: DiffLine[] = []
  lines.forEach((line, index) => {
    if (near(index)) kept.push(line)
    else if (kept.at(-1)?.kind !== 'gap') kept.push({ kind: 'gap', text: '' })
  })
  return kept
}
