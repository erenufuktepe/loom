import type { Job, JiraCard, SkillInfo } from '@shared/models'

/** To do cards to start a chat from: any for a general chat, else the ones Loom remembers for that repo. */
export function cardStarts(cards: JiraCard[], projectId: string | null, count: number): JiraCard[] {
  return cards
    .filter((card) => card.stage === 'todo' && (projectId === null || card.suggestedProjectId === projectId))
    .slice(0, count)
}

/** A repo's skills: the ones its jobs ran, latest first, then the rest in Claude Code's order. */
export function skillStarts(skills: SkillInfo[], jobs: Job[], projectId: string, count: number): SkillInfo[] {
  const used = jobs
    .filter((job) => job.projectId === projectId && job.skill)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .flatMap((job) => skills.find((skill) => skill.name === job.skill) ?? [])
  return [...new Set([...used, ...skills])].slice(0, count)
}

/**
 * The message box after picking a starting point. What a pick before this one filled in is replaced; words of your own stay:
 * after a skill's name, or above a card's text.
 */
export function withStart(text: string, start: string, previous: string | null): string {
  const own = previous !== null && text.startsWith(previous) ? text.slice(previous.length).trim() : text.trim()
  if (!own) return start
  return start.startsWith('/') ? `${start}${own}` : `${own}\n\n${start}`
}
