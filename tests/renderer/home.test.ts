import { describe, expect, it } from 'vitest'
import type { JiraCard, PermissionRequest } from '@shared/models'
import {
  homeHeadline,
  homeJiraCards,
  homeSections,
  jobForCard,
  nextNeedingYou,
  permissionSummary,
  RECENT_MS,
  sidebarGroups,
} from '../../src/renderer/src/state/home'
import { fakeJob } from '../fixtures'

const NOW = 10 * RECENT_MS
const visible = new Set(['p'])

describe('homeSections', () => {
  it('sorts jobs into needs you, failed, working and ready', () => {
    const sections = homeSections(
      [
        fakeJob('ask', { status: 'needs-approval', updatedAt: NOW - 5 }),
        fakeJob('broke', { status: 'failed', updatedAt: NOW - 5 }),
        fakeJob('cut', { status: 'idle', lastOutcome: 'failed', updatedAt: NOW - 5 }),
        fakeJob('run', { status: 'running', turnStartedAt: NOW - 50 }),
        fakeJob('wait', { status: 'queued', turnStartedAt: NOW - 100 }),
        fakeJob('done', { status: 'idle', lastOutcome: 'done', updatedAt: NOW - 5 }),
        fakeJob('stopped', { status: 'idle', lastOutcome: 'stopped', updatedAt: NOW - 5 }),
      ],
      visible,
      NOW,
    )
    expect(sections.needsYou.map((job) => job.id)).toEqual(['ask'])
    expect(sections.failed.map((job) => job.id).sort()).toEqual(['broke', 'cut'])
    expect(sections.working.map((job) => job.id)).toEqual(['wait', 'run'])
    expect(sections.ready.map((job) => job.id)).toEqual(['done'])
  })

  it('drops finished and failed jobs older than a day, but never working or waiting ones', () => {
    const old = NOW - RECENT_MS - 1
    const sections = homeSections(
      [
        fakeJob('done', { status: 'idle', lastOutcome: 'done', updatedAt: old }),
        fakeJob('broke', { status: 'failed', updatedAt: old }),
        fakeJob('ask', { status: 'needs-approval', updatedAt: old }),
        fakeJob('run', { status: 'running', updatedAt: old }),
      ],
      visible,
      NOW,
    )
    expect(sections.ready).toEqual([])
    expect(sections.failed).toEqual([])
    expect(sections.needsYou).toHaveLength(1)
    expect(sections.working).toHaveLength(1)
  })

  it("leaves out jobs of projects that aren't listed, like the standup's hidden one", () => {
    const sections = homeSections([fakeJob('standup', { projectId: 'hidden', status: 'running' })], visible, NOW)
    expect(sections.working).toEqual([])
  })
})

describe('sidebarGroups', () => {
  it('puts approvals before failures, and each job in one group only', () => {
    const groups = sidebarGroups(
      [
        fakeJob('broke', { status: 'failed', updatedAt: NOW - 1 }),
        fakeJob('ask', { status: 'needs-approval', updatedAt: NOW - 9 }),
        fakeJob('run', { status: 'running', updatedAt: NOW - 2 }),
        fakeJob('old', { status: 'idle', lastOutcome: 'done', updatedAt: 3 }),
        fakeJob('new', { status: 'idle', updatedAt: NOW - 3 }),
      ],
      visible,
      NOW,
    )
    expect(groups.needsYou.map((job) => job.id)).toEqual(['ask', 'broke'])
    expect(groups.working.map((job) => job.id)).toEqual(['run'])
    expect(groups.recent.map((job) => job.id)).toEqual(['new', 'old'])
  })

  it('keeps Recent to the limit', () => {
    const jobs = Array.from({ length: 5 }, (_, i) => fakeJob(`j${i}`, { updatedAt: i }))
    expect(sidebarGroups(jobs, visible, NOW, 3).recent.map((job) => job.id)).toEqual(['j4', 'j3', 'j2'])
  })
})

describe('permissionSummary', () => {
  const request = (input: Record<string, unknown>, description?: string): PermissionRequest => ({
    id: 'r',
    jobId: 'j',
    toolName: 'Bash',
    input,
    description,
  })

  it('shows the command, file or path first', () => {
    expect(permissionSummary(request({ description: 'Run tests', command: 'npm test\nmore' }))).toBe('npm test')
    expect(permissionSummary(request({ file_path: '/repo/a.ts', content: 'x' }))).toBe('/repo/a.ts')
  })

  it('falls back to the first text, then the description', () => {
    expect(permissionSummary(request({ query: '  find it ' }))).toBe('find it')
    expect(permissionSummary(request({ count: 3 }, 'Something'))).toBe('Something')
    expect(permissionSummary(request({}))).toBe('')
  })
})

describe('homeHeadline', () => {
  it('counts what is working and what needs you', () => {
    expect(homeHeadline(0, 0)).toBe('Nothing running')
    expect(homeHeadline(1, 0)).toBe('1 job working')
    expect(homeHeadline(3, 1)).toBe('3 jobs working · 1 needs you')
    expect(homeHeadline(0, 2)).toBe('2 need you')
  })
})

describe('homeJiraCards', () => {
  const card = (key: string, stage: JiraCard['stage']) => ({ key, stage }) as JiraCard

  it('splits To do from In progress and cuts each list', () => {
    const cards = [card('A-1', 'todo'), card('A-2', 'in-progress'), card('A-3', 'todo'), card('A-4', 'in-progress')]
    expect(homeJiraCards(cards, 1)).toEqual({ todo: [cards[0]], inProgress: [cards[1]] })
    expect(homeJiraCards(cards).inProgress.map((c) => c.key)).toEqual(['A-2', 'A-4'])
  })
})

describe('jobForCard', () => {
  it("finds the card's most recently updated job", () => {
    const jobs = [
      fakeJob('old', { jiraKey: 'A-1', updatedAt: 1 }),
      fakeJob('new', { jiraKey: 'A-1', updatedAt: 5 }),
      fakeJob('other', { jiraKey: 'A-2', updatedAt: 9 }),
    ]
    expect(jobForCard(jobs, 'A-1')?.id).toBe('new')
    expect(jobForCard(jobs, 'A-9')).toBeNull()
  })
})

describe('nextNeedingYou', () => {
  const jobs = [fakeJob('a'), fakeJob('b')]

  it('starts at the first, then goes round', () => {
    expect(nextNeedingYou(jobs, null)?.id).toBe('a')
    expect(nextNeedingYou(jobs, 'other')?.id).toBe('a')
    expect(nextNeedingYou(jobs, 'a')?.id).toBe('b')
    expect(nextNeedingYou(jobs, 'b')?.id).toBe('a')
  })

  it('is null when nothing needs you', () => {
    expect(nextNeedingYou([], 'a')).toBeNull()
  })
})
