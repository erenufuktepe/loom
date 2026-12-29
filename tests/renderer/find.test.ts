import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptEntry, TranscriptItem } from '@shared/models'
import { findText, findWords, foldText, matchFrom, messageSeq, useFind, type Span } from '../../src/renderer/src/state/find'

const cut = (text: string, spans: Span[]) => spans.map(([start, end]) => text.slice(start, end))

describe('finding text', () => {
  it('ignores case, accents and kinds of space, keeping every place', () => {
    const text = 'İstanbul: Café\ncafe\u00a0CAFÉ 👍 cafe'
    const folded = foldText(text)
    expect(folded).toHaveLength(text.length)
    expect(cut(text, findText(folded, foldText('cafe')))).toEqual(['Café', 'cafe', 'CAFÉ', 'cafe'])
    expect(cut(text, findText(folded, foldText('istanbul: CAFE cafe')))).toEqual(['İstanbul: Café\ncafe'])
  })

  it("doesn't overlap, and finds nothing for nothing", () => {
    expect(findText('aaaaa', 'aa')).toEqual([[0, 2], [2, 4]])
    expect(findText('aaa', '')).toEqual([])
  })

  it('finds words apart from each other, the last one unfinished', () => {
    const text = 'two numbers, a number and twofold sums'
    expect(cut(text, findWords(text, 'two numb'))).toEqual(['two', 'numb', 'numb'])
    expect(cut('c++ or c', findWords('c++ or c', 'c++ o'))).toEqual(['c++', 'o'])
    expect(cut('parse parser', findWords('parse parser', 'parser parse'))).toEqual(['parse', 'parser'])
  })
})

describe('messageSeq', () => {
  it('counts what you and Claude said, leaving out messages without text', () => {
    const items: TranscriptItem[] = [
      { kind: 'user', text: '' },
      { kind: 'user', text: 'a' },
      { kind: 'tool-use', id: 't', name: 'Read', input: {} },
      { kind: 'assistant', text: 'b' },
    ]
    const entries: TranscriptEntry[] = items.map((item, index) => ({ seq: index + 1, item }))
    expect([1, 2, 3].map((message) => messageSeq(entries, message))).toEqual([2, 4, null])
  })
})

describe('matchFrom', () => {
  it('goes on from a place, or stays at the last match', () => {
    const places: Span[] = [[0, 5], [0, 9], [2, 1]]
    expect(matchFrom(places, [0, 6])).toBe(1)
    expect(matchFrom(places, [1, 0])).toBe(2)
    expect(matchFrom(places, [2, 2])).toBe(2)
    expect(matchFrom([], [0, 0])).toBe(-1)
  })
})

describe('useFind', () => {
  afterEach(() => useFind.getState().close())

  it('keeps the search when asked for again, and starts empty for another job', () => {
    const { open, setQuery } = useFind.getState()
    open('a')
    setQuery('cache')
    useFind.getState().focused()
    open('a')
    expect(useFind.getState()).toMatchObject({ query: 'cache', focusDue: true })
    open('b')
    expect(useFind.getState()).toMatchObject({ jobId: 'b', query: '' })
  })

  it('starts at a found message until you type, and closes when another view shows', () => {
    const { open, setQuery, leave } = useFind.getState()
    open('a', 'cache', 3)
    leave('a')
    expect(useFind.getState()).toMatchObject({ jobId: 'a', message: 3 })
    setQuery('caches')
    expect(useFind.getState().message).toBeNull()
    leave(null)
    expect(useFind.getState().jobId).toBeNull()
  })
})
