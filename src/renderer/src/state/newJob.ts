import { branchName } from '@shared/branchName'
import type { JiraCard, RepoInfo, SkillInfo } from '@shared/models'
import { cardPrompt } from './store'

/** How a New job starts: a description, a Jira card, or a skill. */
export type JobSource = 'prompt' | 'jira' | 'skill'

export const SOURCES: { source: JobSource; label: string }[] = [
  { source: 'prompt', label: 'Describe it' },
  { source: 'jira', label: 'Jira card' },
  { source: 'skill', label: 'Skill' },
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

/** What a repo's row in the store says: being read, or what git found. */
export type RepoReading = { status: 'loading' } | { status: 'ready'; repo: RepoInfo | null; failed?: true } | undefined

/**
 * What the form still needs before it can start, in words for beside Start; null when it can. One set to a separate branch
 * waits until its repo could be read: started sooner, the job would run in your own checkout.
 */
export function startBlocker(form: {
  source: JobSource
  hasInput: boolean
  hasCard: boolean
  isolate: boolean
  repo: RepoReading
  branch: string
}): string | null {
  if (!form.hasCard) return 'Pick a card first'
  if (!form.hasInput) return form.source === 'skill' ? 'Pick a skill first' : 'Say what Claude should do'
  if (!form.isolate) return null
  if (form.repo?.status !== 'ready') return 'Reading the repo…'
  if (form.repo.failed) return "The repo can't be read"
  return form.repo.repo === null || form.branch.trim() !== '' ? null : 'Name the branch'
}

/** Where the job will work, in one or two sentences. */
export function startPlan(name: string, repo: RepoReading, isolate: boolean): string {
  if (repo?.status !== 'ready' || repo.failed) return `Works in ${name}.`
  if (!repo.repo) return `Works in the ${name} folder. It isn't a git repo, so it can't have a separate branch.`
  const { branch, changed } = repo.repo
  if (isolate) {
    return `Works in a new copy of ${name}, on its own branch from ${branch ?? 'the current commit'}. Your checkout stays as it is.`
  }
  const waiting = changed > 0 ? `, with your ${changed} uncommitted ${changed === 1 ? 'file' : 'files'}` : ''
  return `Works in your checkout of ${name}${branch ? `, on ${branch}` : ''}${waiting}.`
}

/** The Start button's words: a To do card also moves to In progress. */
export function startLabel(card: JiraCard | null): string {
  return card?.stage === 'todo' ? 'Start and move to In progress' : 'Start job'
}
