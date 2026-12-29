import type { ChatMatch } from '@shared/models'

/** Put around each match by SQLite's snippet(): control characters, which conversations don't have. */
export const MATCH_START = '\u0002'
export const MATCH_END = '\u0003'

const MARKS = new RegExp(`(${MATCH_START}|${MATCH_END})`)

/** How much text goes before the first match, so it shows on the row's one line, and how long a snippet gets. */
const LEAD = 60
const MAX_LENGTH = 240

/**
 * What you typed as an FTS5 query, or null when it's too short to search. Each word is quoted, so nothing in it is
 * FTS5 syntax. All must match, the last one as a prefix unless it ends in punctuation ("C++" is a finished word).
 */
export function searchTerms(query: string): string | null {
  const words = query.replaceAll('\0', ' ').split(/\s+/).filter(Boolean)
  if (words.join('').length < 2) return null
  const unfinished = /[\p{L}\p{N}\p{M}]$/u.test(words.at(-1)!)
  return words.map((word) => `"${word.replaceAll('"', '""')}"`).join(' ') + (unfinished ? ' *' : '')
}

/** A marked snippet as one line of text, with where its matches are. */
export function toSnippet(marked: string): Omit<ChatMatch, 'jobId'> {
  let snippet = ''
  let start: number | null = null
  let matches: [number, number][] = []
  for (const part of marked.replace(/\s+/g, ' ').trim().split(MARKS)) {
    if (part === MATCH_START) start = snippet.length
    else if (part !== MATCH_END) snippet += part
    else if (start !== null) {
      matches.push([start, snippet.length])
      start = null
    }
  }
  const first = matches[0]?.[0] ?? 0
  if (first > LEAD) {
    // From a word's start when there is one in reach.
    const from = first - LEAD
    const space = snippet.indexOf(' ', from)
    const cut = space >= 0 && space < first ? space + 1 : from
    snippet = '…' + snippet.slice(cut)
    matches = matches.map(([from, to]) => [from - cut + 1, to - cut + 1])
  }
  if (snippet.length > MAX_LENGTH) {
    snippet = snippet.slice(0, MAX_LENGTH) + '…'
    matches = matches.filter(([from]) => from < MAX_LENGTH).map(([from, to]) => [from, Math.min(to, MAX_LENGTH)])
  }
  return { snippet, matches }
}
