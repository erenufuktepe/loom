import type { EditorTab } from './editors'
import type { Job, PullRequest } from '@shared/models'

/** What a job workspace's Work pane shows: its changes or its files, and the file picked in that list. */
export interface WorkSelection {
  pane: 'changes' | 'files'
  path: string | null
  oldPath: string | null
}

export const NO_SELECTION: WorkSelection = { pane: 'changes', path: null, oldPath: null }

const PREFIX = 'work:'

/** The key a job's Work pane keeps its open diff or file under, in `compares` / `openFiles`. */
export function workKey(jobId: string): string {
  return PREFIX + jobId
}

export function jobOfWorkKey(key: string): string | null {
  return key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null
}

/** Whether `key` (a tab's, or a Work pane's) stays loaded with these tabs open. */
export function keyKept(tabs: EditorTab[], openKeys: Set<string>, key: string): boolean {
  if (openKeys.has(key)) return true
  const jobId = jobOfWorkKey(key)
  return jobId !== null && tabs.some((tab) => tab.kind === 'job' && tab.jobId === jobId)
}

/** Your open PR for the job's branch, if there is one. */
export function jobPullRequest(job: Job, mine: PullRequest[]): PullRequest | null {
  const branch = job.worktree?.branch
  return branch ? (mine.find((pr) => pr.branch === branch) ?? null) : null
}

/** What the Open PR button asks the job, so Claude pushes the branch and opens the PR from where it is. */
export const OPEN_PR_PROMPT =
  'Push this branch and open a draft pull request for it, with a short title and a description of the change.'
