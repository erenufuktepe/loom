import { describe, expect, it } from 'vitest'
import { importTranscript, summarizeSession } from '../../../src/main/sessions/sessionTranscript'

const line = (value: object) => JSON.stringify(value)
const user = (content: unknown, extra: object = {}) =>
  line({ type: 'user', timestamp: '2026-01-02T10:00:00Z', gitBranch: 'main', message: { role: 'user', content }, ...extra })
const assistant = (content: unknown[]) => line({ type: 'assistant', timestamp: '2026-01-02T10:01:00Z', message: { role: 'assistant', content } })

describe('summarizeSession', () => {
  it('takes the first real prompt, the latest title and branch', () => {
    const text = [
      user('<local-command-stdout>cleared</local-command-stdout>'),
      user('caveat', { isMeta: true }),
      user('Fix the flaky login test'),
      line({ type: 'ai-title', aiTitle: 'Flaky login test' }),
      user([{ type: 'text', text: 'and the logout one' }], { gitBranch: 'fix-login' }),
      line({ type: 'custom-title', customTitle: 'Login tests' }),
      user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }], { gitBranch: 'fix-login' }),
      'not json',
    ].join('\n')
    expect(summarizeSession('s1', text, 1000)).toEqual({
      sessionId: 's1',
      title: 'Login tests',
      firstPrompt: 'Fix the flaky login test',
      branch: 'fix-login',
      lastActiveAt: 1000,
    })
  })

  it('cuts a long first prompt and ignores HEAD as a branch', () => {
    const summary = summarizeSession('s1', user('x'.repeat(500), { gitBranch: 'HEAD' }), 1)
    expect(summary?.firstPrompt).toHaveLength(200)
    expect(summary?.branch).toBeNull()
  })

  it('is null for a session with no prompt of yours (sidechains, interruptions, empty)', () => {
    const text = [user('sub agent', { isSidechain: true }), user('[Request interrupted by user]')].join('\n')
    expect(summarizeSession('s1', text, 1)).toBeNull()
    expect(summarizeSession('s1', '', 1)).toBeNull()
  })
})

describe('importTranscript', () => {
  it('turns the transcript into conversation items: prompts, replies, tool calls and results', () => {
    const text = [
      user('Fix it'),
      line({ type: 'ai-title', aiTitle: 'x' }),
      assistant([{ type: 'thinking', thinking: 'hmm' }]),
      assistant([{ type: 'text', text: 'Looking.' }]),
      assistant([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]),
      user([{ type: 'tool_result', tool_use_id: 't1', content: 'a.ts', is_error: false }]),
      user('meta', { isMeta: true }),
      assistant([{ type: 'text', text: 'Done.' }]),
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'sub' }] } }),
    ].join('\n')
    expect(importTranscript(text)).toEqual([
      { kind: 'user', text: 'Fix it' },
      { kind: 'assistant', text: 'Looking.' },
      { kind: 'tool-use', id: 't1', name: 'Bash', input: { command: 'ls' } },
      { kind: 'tool-result', toolUseId: 't1', text: 'a.ts', isError: false },
      { kind: 'assistant', text: 'Done.' },
    ])
  })

  it('shows a slash command as the command you typed', () => {
    const text = user('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>PR 5</command-args>')
    expect(importTranscript(text)).toEqual([{ kind: 'user', text: '/review PR 5' }])
  })
})
