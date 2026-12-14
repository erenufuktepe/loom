import { describe, expect, it } from 'vitest'
import { shellQuote } from '../../../src/main/machines/shellQuote'

describe('shellQuote', () => {
  it('single-quotes every argument and escapes embedded quotes', () => {
    expect(shellQuote(["it's", '$HOME', '"x"', 'a b'])).toBe(`'it'\\''s' '$HOME' '"x"' 'a b'`)
  })

  it('quotes an empty argument', () => {
    expect(shellQuote(['echo', ''])).toBe("'echo' ''")
  })
})
