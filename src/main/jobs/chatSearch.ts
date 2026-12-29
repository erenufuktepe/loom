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

const FENCE = /^\s*(?:`{3,}|~{3,})(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/
const LINE_START = /^\s*(?:(?:#{1,6}|>|[-*+](?: \[[ xX]\])?)\s+)+/
/** Code (kept as it is), an image or link, bold, struck and italic text, then marks whose other half was cut off. */
const INLINE =
  /(`+)(.+?)\1|!?\[([^\]]*)\]\(([^()\s]*)[^()]*\)|(\*\*|~~)(?=\S)(.+?)\5|(?<!\w)(__)(?=\S)(.+?)(?<=\S)__(?!\.?\w)|(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])|(?<!\w)_(?=[^\s_])([^_]+?)(?<=\S)_(?!\w)|(?<!\w)(?:\*\*|~~|`+)(?=\S)|(?<=\S)(?:\*\*|~~|`+)(?!\w)/g

const isMarked = (text: string) => text.includes(MATCH_START) || text.includes(MATCH_END)

function plainInline(text: string): string {
  return text.replace(INLINE, (_whole: string, ...found: (string | undefined)[]) => {
    const [, code, label, url, , bold, , strong, starred, italic] = found
    if (code !== undefined) return code
    // An address only shows when it's what was found.
    if (label !== undefined) return isMarked(url ?? '') ? `${plainInline(label)} ${url}` : plainInline(label)
    return plainInline(bold ?? strong ?? starred ?? italic ?? '')
  })
}

/** Part of a Markdown message without its syntax; the marks around matches stay where they are. */
function plainText(markdown: string): string {
  const lines = markdown.split('\n')
  const fences = lines.map((line) => FENCE.exec(line)).filter((fence) => fence !== null)
  // An odd one without a language closes a block that began before this part.
  let inCode = fences.length % 2 === 1 && fences[0]![1]!.trim() === ''
  const plain = lines.map((line) => {
    const fence = FENCE.exec(line)
    if (fence) {
      inCode = !inCode
      return isMarked(fence[1]!) ? fence[1]! : ''
    }
    if (inCode) return line
    if (TABLE_RULE.test(line)) return ''
    const row = /^…?\s*\||\|\s*…?$/.test(line)
    const text = plainInline(line.replace(LINE_START, ''))
    return row ? text.replaceAll('|', ' ') : text
  })
  return plain.join('\n')
}

/** A marked snippet of Markdown as one line of plain text, with where its matches are. */
export function toSnippet(marked: string): Pick<ChatMatch, 'snippet' | 'matches'> {
  let snippet = ''
  let start: number | null = null
  let matches: [number, number][] = []
  for (const part of plainText(marked).replace(/\s+/g, ' ').trim().split(MARKS)) {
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
