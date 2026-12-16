import { classHighlighter } from '@lezer/highlight'
import { describe, expect, it } from 'vitest'
import { fenceLanguage, highlightSpans } from '../../src/renderer/src/state/codeHighlight'

describe('fenceLanguage', () => {
  it('knows fence tags by name and alias, any case', () => {
    expect(fenceLanguage('ts')?.name).toBe('TypeScript')
    expect(fenceLanguage('Python')?.name).toBe('Python')
    expect(fenceLanguage('bash')?.name).toBe('Shell')
  })

  it('has none for an unknown or empty tag', () => {
    expect(fenceLanguage('nonsense-lang')).toBeNull()
    expect(fenceLanguage(' ')).toBeNull()
  })
})

describe('highlightSpans', () => {
  it('splits code into coloured runs and keeps every character, line breaks included', async () => {
    const language = (await fenceLanguage('ts')!.load()).language
    const code = "const a = 'x' // note\nreturn a"
    const spans = highlightSpans(code, language, classHighlighter)
    expect(spans.map((span) => span.text).join('')).toBe(code)
    expect(spans).toContainEqual({ text: 'const', classes: 'tok-keyword' })
    expect(spans).toContainEqual({ text: "'x'", classes: 'tok-string' })
    expect(spans).toContainEqual({ text: '// note', classes: 'tok-comment' })
  })
})
