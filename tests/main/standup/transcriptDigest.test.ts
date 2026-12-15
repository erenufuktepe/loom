import { describe, expect, it } from 'vitest'
import { digestTranscript } from '../../../src/main/standup/transcriptDigest'

const SINCE = Date.parse('2026-12-11T00:00:00Z')

function line(type: 'user' | 'assistant', timestamp: string, content: unknown, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    type,
    timestamp,
    cwd: '/work/app',
    gitBranch: 'abc-1-fix',
    message: { role: type, content },
    ...extra,
  })
}

const text = (value: string) => [{ type: 'text', text: value }]

describe('digestTranscript', () => {
  it('keeps prompts and the last reply inside the window', () => {
    const transcript = [
      line('user', '2026-12-10T10:00:00Z', 'old prompt'),
      line('user', '2026-12-11T09:00:00Z', 'fix the retry'),
      line('assistant', '2026-12-11T09:01:00Z', text('Looking.')),
      line('user', '2026-12-11T10:00:00Z', text('now open a PR')),
      line('assistant', '2026-12-11T10:05:00Z', [{ type: 'thinking', thinking: 'hm' }, ...text('Opened #12.')], {
        gitBranch: 'abc-1-retry',
      }),
    ].join('\n')
    expect(digestTranscript(transcript, SINCE)).toEqual({
      folder: '/work/app',
      branch: 'abc-1-retry',
      title: null,
      prompts: ['fix the retry', 'now open a PR'],
      lastReply: 'Opened #12.',
      lastActiveAt: Date.parse('2026-12-11T10:05:00Z'),
    })
  })

  it('skips meta, sidechain, command wrappers and tool results', () => {
    const transcript = [
      line('user', '2026-12-11T09:00:00Z', 'meta', { isMeta: true }),
      line('user', '2026-12-11T09:00:00Z', 'side', { isSidechain: true }),
      line('user', '2026-12-11T09:00:00Z', '<command-name>/mcp</command-name>'),
      line('user', '2026-12-11T09:00:00Z', [{ type: 'tool_result', tool_use_id: 't', content: 'output' }]),
      line('user', '2026-12-11T09:00:00Z', text('[Request interrupted by user]')),
      line('user', '2026-12-11T09:00:00Z', 'This session is being continued…', { isCompactSummary: true }),
      line('user', '2026-12-11T09:00:00Z', 'only in transcript', { isVisibleInTranscriptOnly: true }),
      line('assistant', '2026-12-11T09:01:00Z', text('Done.')),
      line('assistant', '2026-12-11T09:02:00Z', text('API Error: overloaded'), { isApiErrorMessage: true }),
    ].join('\n')
    const digest = digestTranscript(transcript, SINCE)
    expect(digest?.prompts).toEqual([])
    expect(digest?.lastReply).toBe('Done.')
  })

  it('uses the custom title over the AI title', () => {
    const transcript = [
      JSON.stringify({ type: 'ai-title', aiTitle: 'AI name' }),
      JSON.stringify({ type: 'custom-title', customTitle: 'My name' }),
      line('user', '2026-12-11T09:00:00Z', 'go'),
    ].join('\n')
    expect(digestTranscript(transcript, SINCE)?.title).toBe('My name')
  })

  it('returns null when nothing happened in the window', () => {
    expect(digestTranscript(line('user', '2026-12-10T09:00:00Z', 'old'), SINCE)).toBeNull()
  })

  it('cuts long prompts and keeps the latest ones', () => {
    const transcript = Array.from({ length: 15 }, (_, i) =>
      line('user', `2026-12-11T09:${String(i).padStart(2, '0')}:00Z`, String(i % 10).repeat(400)),
    ).join('\n')
    const prompts = digestTranscript(transcript, SINCE)!.prompts
    expect(prompts).toHaveLength(12)
    expect(prompts[0]).toBe('3'.repeat(300) + '…')
    expect(prompts.every((prompt) => prompt.length === 301)).toBe(true)
  })

  it('ignores a cut-off first line', () => {
    const transcript = ['ull,"cwd":"/x"}', line('user', '2026-12-11T09:00:00Z', 'go')].join('\n')
    expect(digestTranscript(transcript, SINCE)?.prompts).toEqual(['go'])
  })
})
