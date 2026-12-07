import { describe, expect, it } from 'vitest'
import { mergeEntries } from '../../src/renderer/src/state/store'

const entry = (seq: number, text = `m${seq}`) => ({ seq, item: { kind: 'user' as const, text } })

describe('mergeEntries', () => {
  it('keeps one entry per sequence number, in order', () => {
    expect(mergeEntries([entry(1), entry(2)], [entry(2), entry(3)])).toEqual([entry(1), entry(2), entry(3)])
  })

  it('sorts live entries that arrived before the loaded ones', () => {
    expect(mergeEntries([entry(3)], [entry(1), entry(2)]).map((e) => e.seq)).toEqual([1, 2, 3])
  })
})
