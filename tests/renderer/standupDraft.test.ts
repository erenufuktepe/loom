import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { describe, expect, it } from 'vitest'
import { standupDraft } from '../../src/renderer/src/state/standupDraft'

const entries = (...items: TranscriptItem[]): TranscriptEntry[] => items.map((item, seq) => ({ seq, item }))

describe('standupDraft', () => {
  it("takes the last code block of the skill's last reply", () => {
    const reply = 'Here it is:\n\n```\n*Yesterday*\n• ABC-1 Fixed it\n```\n\nSources: Jira ok · GitHub ok'
    expect(
      standupDraft(
        entries(
          { kind: 'user', text: '/scrum:daily draft' },
          { kind: 'assistant', text: 'Gathering…\n```\nold\n```' },
          { kind: 'tool-use', id: 't', name: 'Bash', input: {} },
          { kind: 'assistant', text: reply },
          { kind: 'result', costUsd: 0, durationMs: 1, isError: false },
        ),
      ),
    ).toBe('*Yesterday*\n• ABC-1 Fixed it')
  })

  it('takes a fenced block with a language tag', () => {
    expect(standupDraft(entries({ kind: 'assistant', text: '```text\n*Today*\n• Meetings\n```' }))).toBe('*Today*\n• Meetings')
  })

  it('falls back to the whole reply when it has no code block', () => {
    expect(standupDraft(entries({ kind: 'assistant', text: '  *Today*\n• Meetings  ' }))).toBe('*Today*\n• Meetings')
  })

  it('is null before Claude has replied', () => {
    expect(standupDraft(entries({ kind: 'user', text: '/scrum:daily draft' }))).toBeNull()
  })
})
