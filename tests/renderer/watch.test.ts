import { describe, expect, it } from 'vitest'
import type { PermissionRequest, TranscriptEntry } from '@shared/models'
import {
  askDetails,
  keepPlaces,
  swapWatched,
  tileLines,
  toggleWatched,
  watchCandidates,
  watchedJobs,
  withoutAsked,
} from '../../src/renderer/src/state/watch'
import { fakeJob } from '../fixtures'

describe('watchCandidates', () => {
  it('puts jobs needing you first, then working, then the newest, leaving out unlisted projects', () => {
    const jobs = [
      fakeJob('old', { projectId: 'p', updatedAt: 1 }),
      fakeJob('new', { projectId: 'p', updatedAt: 9 }),
      fakeJob('run', { projectId: 'p', status: 'running', updatedAt: 2 }),
      fakeJob('ask', { projectId: 'p', status: 'needs-approval', updatedAt: 3 }),
      fakeJob('hidden', { projectId: 'standup', status: 'running', updatedAt: 99 }),
    ]
    expect(watchCandidates(jobs, new Set(['p'])).map((job) => job.id)).toEqual(['ask', 'run', 'new', 'old'])
    expect(watchCandidates(jobs, new Set(['p']), 2)).toHaveLength(2)
  })
})

describe('watchedJobs', () => {
  const a = fakeJob('a')
  const b = fakeJob('b')
  const jobs = { a, b }

  it('shows your picks that still exist, else the first candidates', () => {
    expect(watchedJobs(['b', 'gone'], [a, b], jobs)).toEqual([b])
    expect(watchedJobs([], [a, b], jobs)).toEqual([a, b])
    expect(watchedJobs(['gone'], [a], jobs)).toEqual([a])
  })
})

describe('toggleWatched', () => {
  it('adds, removes, and lets the oldest pick make room past four', () => {
    expect(toggleWatched(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleWatched(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggleWatched(['a', 'b', 'c', 'd'], 'e')).toEqual(['b', 'c', 'd', 'e'])
  })
})

describe('swapWatched', () => {
  it('puts the job in the other one\'s place, once', () => {
    expect(swapWatched(['a', 'b', 'c'], 'b', 'd')).toEqual(['a', 'd', 'c'])
    expect(swapWatched(['a', 'b', 'c'], 'b', 'a')).toEqual(['a', 'c'])
  })
})

describe('keepPlaces', () => {
  it('leaves tiles where they are when the jobs change order', () => {
    const places = ['a', 'b', 'c']
    expect(keepPlaces(places, ['c', 'a', 'b'])).toBe(places)
  })

  it('puts a new job in the place that came free', () => {
    expect(keepPlaces(['a', 'b', 'c', 'd'], ['e', 'a', 'c', 'd'])).toEqual(['a', 'e', 'c', 'd'])
  })

  it('closes the gap when there are fewer, and adds at the end when there are more', () => {
    expect(keepPlaces(['a', 'b', 'c'], ['a', 'c'])).toEqual(['a', 'c'])
    expect(keepPlaces(['a'], ['b', 'a'])).toEqual(['a', 'b'])
    expect(keepPlaces([], ['b', 'a'])).toEqual(['b', 'a'])
    expect(keepPlaces(['a'], [])).toEqual([])
  })
})

describe('askDetails', () => {
  const ask = (input: Record<string, unknown>) => ({ id: 'q', jobId: 'a', toolName: 'Bash', input }) as PermissionRequest

  it('gives the whole command, then every other field but the description', () => {
    const input = { command: 'npm ci\nnpm test', description: 'Run the tests', dangerouslyDisableSandbox: true, timeout: null }
    expect(askDetails(ask(input))).toEqual({ main: 'npm ci\nnpm test', rest: 'dangerouslyDisableSandbox: true' })
  })

  it('lists the fields of a tool without a command, file or address', () => {
    expect(askDetails(ask({ channel: 'general', tags: ['a'] }))).toEqual({ main: '', rest: 'channel: general\ntags: ["a"]' })
  })
})

describe('withoutAsked', () => {
  it('leaves out the step that waits for your answer', () => {
    const lines = [
      { key: '1', kind: 'tool' as const, tool: 'Bash', text: 'ls' },
      { key: '2', kind: 'tool' as const, tool: 'Bash', text: 'npm test' },
    ]
    const ask = { id: 'q', jobId: 'a', toolName: 'Bash', input: { command: 'npm test' } }
    expect(withoutAsked(lines, [ask])).toEqual([lines[0]])
    expect(withoutAsked(lines, [])).toEqual(lines)
  })
})

describe('tileLines', () => {
  const entry = (seq: number, item: TranscriptEntry['item']): TranscriptEntry => ({ seq, item })

  it('names the files of a message without text', () => {
    const attachments = [{ id: '00000000-a.png', name: 'a.png', kind: 'image' as const, size: 3 }]
    expect(tileLines([entry(1, { kind: 'user', text: '', attachments })])).toEqual([{ key: '1', kind: 'you', text: 'a.png' }])
  })

  it("shows Claude's Markdown as plain text", () => {
    const say = (text: string) => tileLines([entry(1, { kind: 'assistant', text })])[0]!.text
    expect(say('Done:\n\n| case | ok |\n|---|---|\n| **one** | yes |')).toBe('case   ok\none   yes')
    expect(say('Run this:\n\n```ts\nconst a = 1\n\nconst b = 2\n```')).toBe('const b = 2')
    expect(say('```\nnpm test\n\n```')).toBe('npm test')
  })

  it("shows tool steps, Claude's last paragraph, your first line and errors, keeping the last few", () => {
    const entries = [
      entry(1, { kind: 'user', text: 'Fix the test\nmore detail' }),
      entry(2, { kind: 'tool-use', id: 't1', name: 'Bash', input: { command: 'npm test\n--watch' } }),
      entry(3, { kind: 'tool-result', toolUseId: 't1', text: 'ok', isError: false }),
      entry(4, { kind: 'assistant', text: 'First part.\n\nAll green now.' }),
      entry(5, { kind: 'tool-use', id: 't2', name: 'TodoWrite', input: {} }),
      entry(6, { kind: 'error', message: 'Connection lost' }),
    ]
    expect(tileLines(entries)).toEqual([
      { key: '1', kind: 'you', text: 'Fix the test' },
      { key: '2', kind: 'tool', tool: 'Bash', text: 'npm test' },
      { key: '4', kind: 'say', text: 'All green now.' },
      { key: '5', kind: 'tool', tool: 'TodoWrite', text: '' },
      { key: '6', kind: 'error', text: 'Connection lost' },
    ])
    expect(tileLines(entries, 2).map((line) => line.key)).toEqual(['5', '6'])
  })
})
