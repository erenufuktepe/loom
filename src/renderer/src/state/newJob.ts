import { branchName } from '@shared/branchName'
import type { JiraCard, RepoInfo, SkillInfo } from '@shared/models'
import { cardPrompt } from './store'

/** How a New job starts: a description, a Jira card, or a skill. */
export type JobSource = 'prompt' | 'jira' | 'skill'

export const SOURCES: { source: JobSource; label: string; hint: string }[] = [
  { source: 'prompt', label: 'Describe it', hint: 'Tell Claude what to do' },
  { source: 'jira', label: 'From a Jira card', hint: 'Card text becomes the prompt' },
  { source: 'skill', label: 'Run a skill', hint: 'Plugins and project skills' },
]

/** The cards New job offers: To do first, then In progress; done ones are left out. */
export function offeredCards(cards: JiraCard[]): JiraCard[] {
  return [...cards.filter((card) => card.stage === 'todo'), ...cards.filter((card) => card.stage === 'in-progress')]
}

/** A job's title from a card: its key, then its summary. */
export function cardTitle(card: JiraCard): string {
  return `${card.key} ${card.summary}`
}

/** What the prompt box starts with for a card: its text for a chat, its key for a skill (skills take the key). */
export function cardInput(card: JiraCard, source: JobSource): string {
  return source === 'skill' ? card.key : cardPrompt(card)
}

/** The branch name until you edit it: from the card's title, else the skill and its input, else the prompt. */
export function defaultBranch(source: JobSource, prompt: string, title: string | undefined, skill: SkillInfo | null): string {
  if (title) return branchName(title)
  if (source === 'skill' && skill) return branchName(`${skill.name} ${prompt}`)
  return branchName(prompt)
}

/**
 * Whether the form can start. One set to a separate branch waits until its repo could be read: started sooner, the job would
 * run in your own checkout.
 */
export function canStartJob(form: {
  hasInput: boolean
  hasCard: boolean
  isolate: boolean
  repo: { status: 'loading' } | { status: 'ready'; repo: RepoInfo | null; failed?: true } | undefined
  branch: string
}): boolean {
  if (!form.hasInput || !form.hasCard) return false
  if (!form.isolate) return true
  if (form.repo?.status !== 'ready' || form.repo.failed) return false
  return form.repo.repo === null || form.branch.trim() !== ''
}

/** The Start button's words: a To do card also moves to In progress. */
export function startLabel(card: JiraCard | null): string {
  return card?.stage === 'todo' ? 'Start and move to In progress' : 'Start job'
}
