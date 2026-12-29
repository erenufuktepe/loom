import { describe, expect, it } from 'vitest'
import { lineDiff } from '../../src/renderer/src/state/lineDiff'

const SIGNS = { same: ' ', removed: '-', added: '+', gap: '~' }
const drawn = (before: string, after: string) => lineDiff(before, after).map(({ kind, text }) => SIGNS[kind] + text)

describe('lineDiff', () => {
  it('shows a changed line as removed, then added, between unchanged ones', () => {
    expect(drawn('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c'])
  })

  it('keeps the lines both sides have between two changes', () => {
    expect(drawn('a\nx\nb', 'A\nx\nB')).toEqual(['-a', '+A', ' x', '-b', '+B'])
  })

  it('leaves out unchanged lines far from a change', () => {
    expect(drawn('1\n2\n3\n4\n5\n6\n7\n8\n9', '1\n2\n3\n4\n5\n6\n7\n8\nnine')).toEqual(['~', ' 7', ' 8', '-9', '+nine'])
  })

  it('takes text from or to nothing, and ignores line ending differences', () => {
    expect(drawn('', 'a\nb\n')).toEqual(['+a', '+b'])
    expect(drawn('a\n', '')).toEqual(['-a'])
    expect(drawn('a\r\nb', 'a\nc')).toEqual([' a', '-b', '+c'])
  })

  it('stays quick for huge changes', () => {
    const many = (word: string) => Array.from({ length: 5000 }, (_, i) => `${word}${i}`).join('\n')
    expect(lineDiff(many('a'), many('b'))).toHaveLength(10_000)
  })
})
