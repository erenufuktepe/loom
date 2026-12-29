// Text these start reaches past blank lines: link and footnote definitions, and HTML that a blank line doesn't end.
const FAR_REACHING = /^ {0,3}(?:\[[^\]]+\]:|<(?:[!?]|pre\b|script\b|style\b|textarea\b))/im
const FENCE = /^( *)(`{3,}|~{3,})(.*)$/
/** An indented line or a list item may continue the block before it, even after a blank line. */
const CONTINUES = /^(?:\s|(?:[-*+]|\d{1,9}[.)])(?:\s|$))/

/**
 * Cuts Markdown into pieces that render the same apart as together. Only cuts where that is certain (after a blank
 * line, before an unindented line that is not a list item, outside code blocks), so a piece may hold several blocks.
 * As text is added at the end, all pieces but the last stay the same.
 */
export function markdownPieces(text: string): string[] {
  if (text.includes('\r') || FAR_REACHING.test(text)) return [text]
  const pieces: string[] = []
  let start = 0
  let at = 0
  let blankBefore = false
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)
    if (fence !== null) {
      if (mark && mark[2]!.startsWith(fence) && !mark[3]!.trim() && mark[1]!.length <= 3) fence = null
    } else {
      if (blankBefore && line && !CONTINUES.test(line)) {
        pieces.push(text.slice(start, at))
        start = at
      }
      // A fence inside a list item: where it ends depends on the list, so the rest stays whole.
      if (mark && mark[1]) break
      if (mark && !(mark[2]!.startsWith('`') && mark[3]!.includes('`'))) fence = mark[2]!
    }
    blankBefore = line.trim() === ''
    at += line.length + 1
  }
  pieces.push(text.slice(start))
  return pieces
}
