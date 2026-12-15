/** One part of the standup post: a bold heading (`*Today*`) and its bullets. */
export interface StandupSection {
  heading: string | null
  items: string[]
}

const HEADING = /^\*([^*]+)\*$/
const BULLET = /^[•\-*]\s+/

/** Splits the skill's Slack-style post into sections, so the panel can show headings and lists. */
export function parseStandup(text: string): StandupSection[] {
  const sections: StandupSection[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = HEADING.exec(line)
    if (heading) {
      sections.push({ heading: heading[1]!.trim(), items: [] })
      continue
    }
    if (sections.length === 0) sections.push({ heading: null, items: [] })
    sections[sections.length - 1]!.items.push(line.replace(BULLET, ''))
  }
  return sections
}

export type CardKeyPart = { text: string } | { key: string }

/** Splits a bullet around Jira card keys (`PLAT-142`), so each key can link to its card. */
export function cardKeyParts(text: string): CardKeyPart[] {
  const parts: CardKeyPart[] = []
  let last = 0
  for (const match of text.matchAll(/\b[A-Z][A-Z0-9]+-\d+\b/g)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    parts.push({ key: match[0] })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

/** The Slack link to the posted reply, from the skill's answer after posting; null when it didn't post. */
export function postedLink(text: string): string | null {
  const match = /https:\/\/[\w.-]+\.slack\.com\/archives\/[^\s|>)]+/.exec(text)
  return match ? match[0].replace(/[.,]+$/, '') : null
}
