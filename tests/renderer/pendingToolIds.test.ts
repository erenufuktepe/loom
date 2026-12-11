import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '@shared/models'
import { pendingToolIds } from '../../src/renderer/src/state/pendingToolIds'

const entries = (...items: TranscriptItem[]) => items.map((item, index) => ({ seq: index + 1, item }))
const use = (id: string): TranscriptItem => ({ kind: 'tool-use', id, name: 'Bash', input: {} })
const result = (id: string): TranscriptItem => ({ kind: 'tool-result', toolUseId: id, text: '', isError: false })
const user = (text: string): TranscriptItem => ({ kind: 'user', text })

describe('pendingToolIds', () => {
  it('lists calls of the current turn that have no result yet', () => {
    expect(pendingToolIds(entries(user('go'), use('a'), result('a'), use('b'), use('c')))).toEqual(new Set(['b', 'c']))
  })

  it('leaves out calls from earlier turns that were cut off', () => {
    expect(pendingToolIds(entries(user('go'), use('old'), user('again'), use('new')))).toEqual(new Set(['new']))
  })

  it('is empty when nothing is waiting', () => {
    expect(pendingToolIds(entries(user('go'), use('a'), result('a')))).toEqual(new Set())
    expect(pendingToolIds([])).toEqual(new Set())
  })
})
