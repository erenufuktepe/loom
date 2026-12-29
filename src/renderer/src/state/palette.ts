import type { JobStatus } from '@shared/models'
import type { ShortcutId } from './shortcuts'

export type PaletteGroup = 'Jobs' | 'Pages' | 'Actions' | 'Repos'

/** One row of the command palette. */
export interface PaletteItem {
  id: string
  group: PaletteGroup
  label: string
  /** Shown dimmed after the label, and searched too. */
  detail?: string
  /** Other words that find it; never shown. */
  keywords?: string
  /** A job's status, for its dot. */
  status?: JobStatus
  /** The repo colour of a job or repo. */
  colour?: string
  shortcut?: ShortcutId
  /** Left out until something is typed, to keep the first list short. */
  searchOnly?: boolean
  run(): void
}

export interface PaletteResult {
  item: PaletteItem
  /** Indexes of the matched letters. */
  labelHits: number[]
  detailHits: number[]
}

const WORD_START = 8
const CONSECUTIVE = 7
const TEXT_START = 2
const GAP = 2
/** Below this per typed letter the letters are only scattered through the text, which nobody means. */
const MIN_PER_LETTER = 3
const DETAIL_WEIGHT = 0.6
const KEYWORDS_WEIGHT = 0.5
const MAX_RESULTS = 50

/** One comparable letter per UTF-16 unit, so indexes stay those of the text: no case, no accents. */
function fold(text: string): string[] {
  return text.split('').map((char) => char.normalize('NFD').charAt(0).toLowerCase())
}

function wordStarts(text: string): boolean[] {
  return text.split('').map((char, index) => {
    if (!/[\p{L}\p{N}]/u.test(char)) return false
    const before = text[index - 1]
    return !before || !/[\p{L}\p{N}]/u.test(before) || (/\p{Lu}/u.test(char) && /\p{Ll}/u.test(before))
  })
}

/**
 * Finds the letters of `word` in `text`, in order, picking the places that score best: word starts and letters next to
 * each other win, gaps cost. Null when they aren't all there, or only scattered.
 */
export function fuzzyMatch(word: string, text: string): { score: number; hits: number[] } | null {
  const wanted = fold(word)
  const letters = fold(text)
  if (wanted.length === 0 || wanted.length > letters.length) return null
  const starts = wordStarts(text)
  // from[i][j]: where letter i - 1 sits in the best match that has letter i at j.
  const from: number[][] = []
  let previous: number[] = []
  for (let i = 0; i < wanted.length; i++) {
    const row: number[] = new Array<number>(letters.length).fill(-Infinity)
    const back: number[] = new Array<number>(letters.length).fill(-1)
    let bestBefore = -Infinity
    let bestAt = -1
    for (let j = 0; j < letters.length; j++) {
      // Letters two or more places back leave a gap.
      if (i > 0 && j >= 2 && previous[j - 2]! > bestBefore) {
        bestBefore = previous[j - 2]!
        bestAt = j - 2
      }
      if (letters[j] !== wanted[i]) continue
      const own = 1 + (starts[j] ? WORD_START : 0) + (j === 0 ? TEXT_START : 0)
      if (i === 0) {
        row[j] = own
        continue
      }
      const next = j > 0 ? previous[j - 1]! + CONSECUTIVE : -Infinity
      const gap = bestBefore - GAP
      row[j] = own + Math.max(next, gap)
      back[j] = next >= gap ? j - 1 : bestAt
    }
    from.push(back)
    previous = row
  }
  const score = Math.max(...previous)
  if (score < wanted.length * MIN_PER_LETTER) return null
  const hits: number[] = []
  for (let i = wanted.length - 1, at = previous.indexOf(score); i >= 0; at = from[i]![at]!, i--) hits.unshift(at)
  return { score, hits }
}

/**
 * The rows for what's typed, best first: each word must match the label, the detail or the keywords. With nothing
 * typed, every row that isn't `searchOnly`, in the given order.
 */
export function searchPalette(items: PaletteItem[], query: string): PaletteResult[] {
  const words = query.split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return items.filter((item) => !item.searchOnly).map((item) => ({ item, labelHits: [], detailHits: [] }))
  }
  const found: { result: PaletteResult; score: number }[] = []
  for (const item of items) {
    const result = matchItem(item, words)
    if (result) found.push(result)
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS)
    .map(({ result }) => result)
}

function matchItem(item: PaletteItem, words: string[]): { result: PaletteResult; score: number } | null {
  const labelHits = new Set<number>()
  const detailHits = new Set<number>()
  let total = 0
  for (const word of words) {
    const label = fuzzyMatch(word, item.label)
    const detail = item.detail ? fuzzyMatch(word, item.detail) : null
    const keywords = item.keywords ? fuzzyMatch(word, item.keywords) : null
    const labelScore = label?.score ?? 0
    const detailScore = (detail?.score ?? 0) * DETAIL_WEIGHT
    const keywordsScore = (keywords?.score ?? 0) * KEYWORDS_WEIGHT
    const best = Math.max(labelScore, detailScore, keywordsScore)
    if (best === 0) return null
    total += best
    if (best === labelScore) label?.hits.forEach((hit) => labelHits.add(hit))
    else if (best === detailScore) detail?.hits.forEach((hit) => detailHits.add(hit))
  }
  // Of two labels that match alike the shorter one is closer.
  if (labelHits.size > 0) total -= item.label.length / 100
  return { result: { item, labelHits: [...labelHits], detailHits: [...detailHits] }, score: total }
}

/**
 * Results under their group: the group of the best row first, and the ranking kept inside each. The first row stays the
 * best match, so Enter picks the same one.
 */
export function groupResults(results: PaletteResult[]): PaletteResult[] {
  const groups = [...new Set(results.map((result) => result.item.group))]
  return groups.flatMap((group) => results.filter((result) => result.item.group === group))
}

/** Splits a text into runs of matched and other letters. */
export function highlight(text: string, hits: number[]): { text: string; hit: boolean }[] {
  const matched = new Set(hits)
  const parts: { text: string; hit: boolean }[] = []
  for (let index = 0; index < text.length; index++) {
    const hit = matched.has(index)
    const last = parts[parts.length - 1]
    if (last?.hit === hit) last.text += text[index]
    else parts.push({ text: text[index]!, hit })
  }
  return parts
}

/** Where a key moves the selection in a list of `count` rows (the arrows wrap); null for any other key. */
export function moveSelection(key: string, index: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowDown':
      return (index + 1) % count
    case 'ArrowUp':
      return (index - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}
