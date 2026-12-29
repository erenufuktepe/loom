/** Put around each match by SQLite's snippet(): control characters, which conversations don't have. */
export const MATCH_START = '\u0002'
export const MATCH_END = '\u0003'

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

/**
 * A Markdown message without its syntax, a table's row as its cells with space between; the marks around
 * matches stay where they are. `part`: it may begin in the middle of a message, so maybe inside a code block.
 */
export function plainText(markdown: string, { part }: { part: boolean }): string {
  const lines = markdown.split('\n')
  const fences = lines.map((line) => FENCE.exec(line)).filter((fence) => fence !== null)
  // An odd one without a language closes a block that began before this part.
  let inCode = part && fences.length % 2 === 1 && fences[0]![1]!.trim() === ''
  const plain = lines.flatMap((line) => {
    const fence = FENCE.exec(line)
    if (fence) {
      inCode = !inCode
      return isMarked(fence[1]!) ? fence[1]! : []
    }
    if (inCode) return line
    if (TABLE_RULE.test(line)) return []
    const row = /^…?\s*\||\|\s*…?$/.test(line)
    const text = plainInline(line.replace(LINE_START, ''))
    if (!row) return text
    const cells = text.split('|').map((cell) => cell.trim())
    return cells.filter(Boolean).join('   ')
  })
  return plain.join('\n')
}
