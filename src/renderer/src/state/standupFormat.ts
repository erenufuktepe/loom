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

/** The Slack link to the posted reply, from the skill's answer after posting; null when it didn't post. */
export function postedLink(text: string): string | null {
  const match = /https:\/\/[\w.-]+\.slack\.com\/archives\/[^\s|>)]+/.exec(text)
  return match ? match[0].replace(/[.,]+$/, '') : null
}

/** Why it didn't post, from the skill's answer: without the draft's code block (the panel shows it) or a leading "Not posted.". */
export function notPostedReason(text: string): string {
  const reason = text
    .replace(/```[\s\S]*?(```|$)/g, '')
    .replace(/^\s*not posted[.:!]?\s*/i, '')
    .replace(/[\s:]+$/, '')
    .trim()
  return reason || 'It did not post.'
}
