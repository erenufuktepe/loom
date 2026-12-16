import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from '../../src/renderer/src/components/Markdown'

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

describe('Markdown', () => {
  it('renders headings, emphasis, lists and code instead of the raw marks', () => {
    const out = html('## Plan\n\n**Bold** and `code`\n\n- one\n- two\n\n```ts\nconst a = 1\n```')
    expect(out).toContain('<h2>Plan</h2>')
    expect(out).toContain('<strong>Bold</strong>')
    expect(out).toContain('<code>code</code>')
    expect(out).toContain('<li>one</li>')
    expect(out).toContain('<pre><code class="language-ts">const a = 1\n</code></pre>')
  })

  it('renders GitHub tables', () => {
    expect(html('| a | b |\n| - | - |\n| 1 | 2 |')).toContain('<td>1</td>')
  })

  it('opens links in the browser', () => {
    expect(html('[docs](https://example.com)')).toContain(
      '<a href="https://example.com" target="_blank" rel="noreferrer">docs</a>',
    )
  })

  it('keeps raw HTML as text', () => {
    const out = html('<img src=x onerror="alert(1)">')
    expect(out).not.toContain('<img')
  })
})
