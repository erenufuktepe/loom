import { describe, expect, it } from 'vitest'
import { MATCH_END, MATCH_START, searchTerms, toSnippet } from '../../../src/main/jobs/chatSearch'

const hit = (text: string) => MATCH_START + text + MATCH_END

describe('searchTerms', () => {
  it('quotes every word and leaves the last one open', () => {
    expect(searchTerms('  fix   the pars')).toBe('"fix" "the" "pars" *')
    expect(searchTerms('say "hi')).toBe('"say" """hi" *')
  })

  it('takes a last word ending in punctuation as finished', () => {
    expect(searchTerms('C++')).toBe('"C++"')
  })

  it('needs two characters', () => {
    expect(searchTerms(' a ')).toBeNull()
    expect(searchTerms('')).toBeNull()
    expect(searchTerms('ab')).toBe('"ab" *')
  })
})

describe('toSnippet', () => {
  it('puts the text on one line and finds the matches', () => {
    const { snippet, matches } = toSnippet(`…the\n\n  ${hit('cold')} ${hit('cache')} is slow\n`)
    expect(snippet).toBe('…the cold cache is slow')
    expect(matches.map(([from, to]) => snippet.slice(from, to))).toEqual(['cold', 'cache'])
  })

  it('cuts a long lead at a word, so the match shows', () => {
    const { snippet, matches } = toSnippet(`${'word '.repeat(40)}${hit('cache')} end`)
    expect(snippet).toMatch(/^…word /)
    expect(matches[0]![0]).toBeLessThanOrEqual(61)
    expect(snippet.slice(...matches[0]!)).toBe('cache')
  })

  it('cuts inside a long lead without spaces', () => {
    const { snippet, matches } = toSnippet(`${'x'.repeat(500)}/${hit('cache')}`)
    expect(snippet.slice(...matches[0]!)).toBe('cache')
    expect(snippet.length).toBeLessThan(80)
  })

  it('cuts a long end and the matches with it', () => {
    const { snippet, matches } = toSnippet(`${hit('a')} ${'x'.repeat(300)} ${hit('b')}`)
    expect(snippet).toHaveLength(241)
    expect(matches).toEqual([[0, 1]])
  })

  it('is empty for no text', () => {
    expect(toSnippet('')).toEqual({ snippet: '', matches: [] })
  })
})
