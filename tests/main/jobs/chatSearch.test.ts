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

  it('shows Markdown as plain text, with the matches where they were', () => {
    const plain = (marked: string) => {
      const { snippet, matches } = toSnippet(marked)
      return [snippet, ...matches.map(([from, to]) => snippet.slice(from, to))]
    }
    expect(plain(`## Answer\n\n\`${hit('add')}\` sums **${hit('two')}** numbers:\n\n\`\`\`ts\nadd(1, 2)\n\`\`\``)).toEqual([
      'Answer add sums two numbers: add(1, 2)',
      'add',
      'two',
    ])
    expect(plain(`| a | b |\n|---|:-:|\n| 1 | ${hit('two')} |`)).toEqual(['a b 1 two', 'two'])
    expect(plain(`- [x] *${hit('done')}* and ~~old~~ __strong__\n> quote _it_`)).toEqual(['done and old strong quote it', 'done'])
    expect(plain(`See [the ${hit('docs')}](https://example.com) or [here](https://example.com/${hit('page')})`)).toEqual([
      'See the docs or here https://example.com/page',
      'docs',
      'page',
    ])
  })

  it('keeps characters that only look like Markdown', () => {
    const same = ['snake_case and __init__.py', '2 * 3 * 4', 'cat a | grep b', 'a#b C# x > y']
    for (const text of same) expect(toSnippet(text).snippet).toBe(text)
    expect(toSnippet('Use `**kwargs` and `__init__`').snippet).toBe('Use **kwargs and __init__')
    expect(toSnippet('```py\n# note\nf(**kwargs)\n```').snippet).toBe('# note f(**kwargs)')
  })

  it('copes with marks whose other half was cut off', () => {
    expect(toSnippet(`…bold** then \`code and **${hit('more')}…`).snippet).toBe('…bold then code and more…')
    expect(toSnippet(`…x = 1  # one\n\`\`\`\n**${hit('After')}** it`).snippet).toBe('…x = 1 # one After it')
    expect(toSnippet(`\`\`\`${hit('python')}\nx = 1\n\`\`\``).snippet).toBe('python x = 1')
  })

  it('is empty for no text', () => {
    expect(toSnippet('')).toEqual({ snippet: '', matches: [] })
  })
})
