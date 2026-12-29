import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '@shared/models'
import { conversationFileName, conversationMarkdown } from '../../../src/main/jobs/conversationMarkdown'
import { fakeJob } from '../../fixtures'

describe('conversationMarkdown', () => {
  it('writes who said what, with a line per tool call', () => {
    const items: TranscriptItem[] = [
      { kind: 'user', text: 'Fix it', attachments: [{ id: 'x', name: 'log.txt', kind: 'file', size: 1 }] },
      { kind: 'assistant', text: 'Looking.' },
      { kind: 'tool-use', id: '1', name: 'Read', input: { file_path: 'a.ts' } },
      { kind: 'tool-result', toolUseId: '1', text: 'secret output', isError: false },
      { kind: 'tool-use', id: '2', name: 'Bash', input: { command: 'echo `date`' } },
      { kind: 'error', message: 'It broke\nbadly' },
      { kind: 'result', isError: true, durationMs: 1, costUsd: 0 },
      { kind: 'user', text: 'Again' },
    ]
    const job = fakeJob('j', { title: 'Fix the parser', jiraKey: 'ABC-1', createdAt: 0 })
    const text = conversationMarkdown(job, 'demo', items.map((item, index) => ({ seq: index + 1, item })))
    expect(text).toBe(
      [
        '# Fix the parser',
        'demo · ABC-1 · 1970-01-01',
        '## You',
        'Fix it',
        '- Attached: log.txt',
        '## Claude',
        'Looking.',
        '- Read: `a.ts`\n- Bash: `` echo `date` ``',
        '> **Error:** It broke\n> badly',
        '## You',
        'Again\n',
      ].join('\n\n'),
    )
  })
})

describe('conversationFileName', () => {
  it('keeps only what a file name can have', () => {
    expect(conversationFileName('Fix a/b: "why?"\tnow...')).toBe('Fix a b why now.md')
    expect(conversationFileName('???')).toBe('Conversation.md')
  })
})
