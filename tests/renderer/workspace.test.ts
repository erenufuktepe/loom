import { describe, expect, it } from 'vitest'
import type { PullRequest } from '@shared/models'
import { filterFiles, jobOfWorkKey, jobPullRequest, keyKept, workKey } from '../../src/renderer/src/state/workspace'
import { fakeJob } from '../fixtures'

describe('work keys', () => {
  it('round-trips a job id and tells tab keys apart', () => {
    expect(jobOfWorkKey(workKey('j1'))).toBe('j1')
    expect(jobOfWorkKey('file:job:j1:a.ts')).toBeNull()
  })

  it('keeps a Work pane loaded while its job tab is open', () => {
    const tabs = [{ kind: 'job' as const, jobId: 'j1' }]
    const open = new Set(['job:j1'])
    expect(keyKept(tabs, open, workKey('j1'))).toBe(true)
    expect(keyKept(tabs, open, workKey('j2'))).toBe(false)
    expect(keyKept(tabs, open, 'job:j1')).toBe(true)
  })
})

describe('filterFiles', () => {
  const files = ['src/App.tsx', 'src/state/store.ts', 'README.md']

  it('matches part of the path, case ignored, and counts what it cuts', () => {
    expect(filterFiles(files, 'STATE')).toEqual({ shown: ['src/state/store.ts'], more: 0 })
    expect(filterFiles(files, '', 2)).toEqual({ shown: ['src/App.tsx', 'src/state/store.ts'], more: 1 })
  })
})

describe('jobPullRequest', () => {
  const pr = (number: number, branch: string | null) => ({ number, branch }) as PullRequest

  it("finds your PR for the job's branch", () => {
    const job = fakeJob('j1', { worktree: { root: '/w', path: '/w', branch: 'app-1-fix', baseRef: 'main' } })
    expect(jobPullRequest(job, [pr(1, 'other'), pr(2, 'app-1-fix')])?.number).toBe(2)
    expect(jobPullRequest(fakeJob('j2'), [pr(2, 'app-1-fix')])).toBeNull()
  })
})
