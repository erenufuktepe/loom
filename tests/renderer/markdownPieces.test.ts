import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown, StreamingMarkdown } from '../../src/renderer/src/components/Markdown'
import { markdownPieces } from '../../src/renderer/src/state/markdownPieces'

// Blocks are separated by a line break that draws nothing, except between pieces.
const flat = (html: string) => html.replace(/>\n+</g, '><').trim()
const whole = (text: string) => flat(renderToStaticMarkup(createElement(Markdown, { text })))
const pieced = (text: string) => flat(renderToStaticMarkup(createElement(StreamingMarkdown, { text })))

const REPLY = [
  '# Title',
  'A paragraph with **bold**\nand a second line.',
  '- one\n\n  still one\n\n- two\n  - nested\n\n      indented code',
  '**Bold start** after a list',
  '1. first\n\n   ```ts\nconst a = 1\n\nconst b = 2\n   ```\n\n2. second',
  'After it.',
  '```ts\nconst a = 1\n\n# not a heading\n\n~~~\n\n- not a list\n```',
  '~~~~\n```\n\ntext\n\n~~~\n~~~~',
  '| a | b |\n| - | - |\n| 1 | 2 |',
  '> quote\n\n> another\n\n    code by indent\n\n    more',
  'Setext\n---',
  '***',
  '````md\n```\n\ninner\n```\n\nouter\n````',
  'The end `with code`.',
].join('\n\n')

describe('markdownPieces', () => {
  it('cuts before a paragraph, heading or code block that follows a blank line', () => {
    expect(markdownPieces('# A\n\ntext\n\n```\nx\n\ny\n```\n\nend')).toEqual([
      '# A\n\n',
      'text\n\n',
      '```\nx\n\ny\n```\n\n',
      'end',
    ])
  })

  it('keeps lists and indented lines with what comes before them', () => {
    expect(markdownPieces('intro\n\n- a\n\n- b\n\n  more\n\n1. c')).toHaveLength(1)
  })

  it('stays whole with definitions or HTML that reach past blank lines, and Windows line ends', () => {
    expect(markdownPieces('see [x]\n\nmore\n\n[x]: https://example.com')).toHaveLength(1)
    expect(markdownPieces('a[^1]\n\nb\n\n[^1]: note')).toHaveLength(1)
    expect(markdownPieces('<!-- a\n\nb -->\n\nc')).toHaveLength(1)
    expect(markdownPieces('a\r\n\r\nb')).toHaveLength(1)
  })

  it('loses no text, and draws the same as the whole at every point of a streamed reply', () => {
    for (let end = 1; end <= REPLY.length; end++) {
      const text = REPLY.slice(0, end)
      expect(markdownPieces(text).join('')).toBe(text)
      expect(pieced(text)).toBe(whole(text))
    }
    // Renders every prefix twice: a second of work, more on a busy machine.
  }, 30_000)

  it('only changes the last piece as text is added, until something needs the whole', () => {
    const before = markdownPieces('# A\n\none\n\ntwo')
    const after = markdownPieces('# A\n\none\n\ntwo and more\n\nthree')
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2))
  })
})
