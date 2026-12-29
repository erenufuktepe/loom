import { describe, expect, it } from 'vitest'
import type { Job, JobActivity, TranscriptEntry } from '@shared/models'
import { canRetry, formatDuration, jobLabel } from '../../src/renderer/src/state/jobLabel'

const job = (patch: Partial<Job> = {}): Job => ({
  id: 'j',
  projectId: 'p',
  title: 'Fix it',
  titleSource: 'auto',
  kind: 'chat',
  skill: null,
  jiraKey: null,
  worktree: null,
  sessionId: null,
  status: 'idle',
  costUsd: 0,
  turnStartedAt: null,
  lastOutcome: null,
  unread: false,
  model: null,
  effort: null,
  mode: null,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
})
const tool = (summary: string): JobActivity => ({ phase: 'tool', tool: { name: 'Bash', summary }, since: 0 })

describe('jobLabel', () => {
  it('asks for approval', () => {
    expect(jobLabel(job({ status: 'needs-approval' }), tool('rm x'))).toEqual({
      short: 'needs you',
      line: 'Waiting for your approval',
      live: true,
    })
  })

  it('says a job is queued', () => {
    expect(jobLabel(job({ status: 'queued' }), undefined)).toEqual({
      short: 'queued',
      line: 'Queued: waiting for a free slot',
      live: true,
    })
  })

  it('names the running tool, or the tool when it has no summary', () => {
    expect(jobLabel(job({ status: 'running' }), tool('npm test'))).toEqual({
      short: 'working',
      line: 'Running npm test…',
      live: true,
    })
    expect(jobLabel(job({ status: 'running' }), tool('')).line).toBe('Using Bash…')
  })

  it('says what a tool does with its file, and names one it does not know', () => {
    const using = (name: string, summary: string) =>
      jobLabel(job({ status: 'running' }), { phase: 'tool', tool: { name, summary }, since: 0 }).line
    expect(using('Read', 'src/a.ts')).toBe('Reading src/a.ts…')
    expect(using('Grep', 'TODO')).toBe('Searching for TODO…')
    expect(using('mcp__tracker__add_comment', '')).toBe('Using add_comment…')
  })

  it('says writing while text streams', () => {
    expect(jobLabel(job({ status: 'running' }), { phase: 'writing', since: 0 }).line).toBe('Writing…')
  })

  it('says thinking while thinking or before any activity', () => {
    expect(jobLabel(job({ status: 'running' }), { phase: 'thinking', since: 0 }).line).toBe('Thinking…')
    expect(jobLabel(job({ status: 'running' }), undefined)).toEqual({ short: 'working', line: 'Thinking…', live: true })
  })

  it('reports a failed job', () => {
    expect(jobLabel(job({ status: 'failed', lastOutcome: 'failed' }), undefined)).toEqual({
      short: 'failed',
      line: 'Failed',
      live: false,
    })
  })

  it('reports how the last turn ended', () => {
    expect(jobLabel(job({ lastOutcome: 'done' }), undefined)).toEqual({ short: 'done', line: 'Done', live: false })
    expect(jobLabel(job({ lastOutcome: 'stopped' }), undefined)).toEqual({ short: 'stopped', line: 'Stopped', live: false })
    expect(jobLabel(job({ lastOutcome: 'failed' }), undefined)).toEqual({ short: 'failed', line: 'Failed', live: false })
  })

  it('gives an old job no label', () => {
    expect(jobLabel(job(), undefined)).toEqual({ short: '', line: '', live: false })
  })
})

describe('canRetry', () => {
  const said: TranscriptEntry[] = [{ seq: 1, item: { kind: 'user', text: 'Go' } }]

  it('only offers a failed or stopped message, while nothing runs', () => {
    expect(canRetry(job({ status: 'failed', lastOutcome: 'failed' }), said)).toBe(true)
    expect(canRetry(job({ lastOutcome: 'stopped' }), said)).toBe(true)
    expect(canRetry(job({ lastOutcome: 'done' }), said)).toBe(false)
    expect(canRetry(job({ status: 'needs-approval', lastOutcome: 'stopped' }), said)).toBe(false)
    expect(canRetry(job({ status: 'queued', lastOutcome: 'stopped' }), said)).toBe(false)
    expect(canRetry(job({ lastOutcome: 'stopped' }), [])).toBe(false)
  })
})

describe('formatDuration', () => {
  it('shows seconds, then minutes and seconds, then hours and minutes', () => {
    expect(formatDuration(0)).toBe('0s')
    expect(formatDuration(59_999)).toBe('59s')
    expect(formatDuration(72_000)).toBe('1m 12s')
    expect(formatDuration(3_780_000)).toBe('1h 3m')
  })

  it('never goes negative', () => {
    expect(formatDuration(-500)).toBe('0s')
  })
})
