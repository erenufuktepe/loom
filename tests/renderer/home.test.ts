import { describe, expect, it } from 'vitest'
import type { JiraCard, Job, PermissionRequest } from '@shared/models'
import {
  approvalText,
  homeHeadline,
  homeJiraCards,
  homeSections,
  jobForCard,
  nextNeedingYou,
  permissionSummary,
  RECENT_MS,
  sidebarGroups,
  startRepos,
  whenText,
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

describe('approvalText', () => {
  const ask = (toolName: string, input: Record<string, unknown>, extra: Partial<PermissionRequest> = {}) =>
    approvalText({ id: 'r', jobId: 'j', toolName, input, ...extra })

  it('shows the whole command and why Claude wants it', () => {
    expect(ask('Bash', { command: 'set -e\nnpm test\n', description: 'Run tests' })).toEqual({
      what: 'Run a command',
      detail: 'set -e\nnpm test',
      reason: 'Run tests',
    })
    expect(ask('Bash', { command: 'ls', dangerouslyDisableSandbox: true }).what).toBe('Run a command outside the sandbox')
  })

  it('names the file an edit is for', () => {
    expect(ask('Edit', { file_path: 'src/a.ts', old_string: 'x' })).toEqual({ what: 'Edit a file', detail: 'src/a.ts', reason: null })
  })

  it("lists everything another tool was given, and prefers Claude Code's own title", () => {
    expect(ask('mcp__x__remove', { path: '/a', recursive: true })).toMatchObject({
      what: 'Use mcp__x__remove',
      detail: 'path: /a\nrecursive: true',
    })
    expect(ask('constructor', {}, { title: 'Do it?' })).toEqual({ what: 'Do it?', detail: '', reason: null })
  })
})

describe('homeHeadline', () => {
  const list = (count: number, status: Job['status'] = 'idle') => Array.from({ length: count }, (_, i) => fakeJob(`${status}${i}`, { status }))
  const none = { needsYou: [], failed: [], working: [], ready: [] }

  it('says what needs you first, and never counts a queued job as working', () => {
    expect(homeHeadline({ ...none, needsYou: list(1), failed: list(1), working: [...list(2, 'running'), ...list(1, 'queued')] })).toBe(
      '1 needs you · 1 failed · 2 working · 1 queued',
    )
    expect(homeHeadline({ ...none, needsYou: list(2), ready: list(3) })).toBe('2 need you')
  })

  it('says what is ready when nothing runs', () => {
    expect(homeHeadline({ ...none, ready: list(3) })).toBe('3 ready to review')
    expect(homeHeadline(none)).toBe('Nothing running')
  })
})

describe('whenText', () => {
  const at = (day: number, hour: number) => new Date(2026, 2, day, hour, 5).getTime()
  // Newer ICU puts a narrow space before PM.
  const text = (then: number, now: number) => whenText(then, now, 'en-US').replace(/\s/g, ' ')

  it('adds the day unless it was today', () => {
    expect(text(at(9, 14), at(9, 18))).toBe('2:05 PM')
    expect(text(at(8, 23), at(9, 1))).toBe('yesterday 11:05 PM')
    expect(text(at(1, 9), at(9, 1))).toBe('Mar 1 9:05 AM')
  })
})

describe('startRepos', () => {
  it('names the first few repos', () => {
    expect(startRepos(['a'])).toBe('a')
    expect(startRepos(['a', 'b', 'c', 'd'])).toBe('a, b, c, and d')
    expect(startRepos(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more')
  })
})

describe('homeJiraCards', () => {
  const card = (key: string, stage: JiraCard['stage']) => ({ key, stage }) as JiraCard
  const cards = [card('A-1', 'todo'), card('A-2', 'in-progress'), card('A-3', 'todo'), card('A-4', 'in-progress'), card('A-5', 'done')]

  it('splits To do from In progress, cuts each list and counts what it cut', () => {
    expect(homeJiraCards(cards, new Set(), 1)).toEqual({ todo: [cards[0]], inProgress: [cards[1]], more: 2 })
    expect(homeJiraCards(cards)).toMatchObject({ inProgress: [cards[1], cards[3]], more: 0 })
  })

  it('leaves out cards whose job is already on Home', () => {
    expect(homeJiraCards(cards, new Set(['A-1', 'A-2']))).toEqual({ todo: [cards[2]], inProgress: [cards[3]], more: 0 })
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
