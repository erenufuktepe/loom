import { describe, expect, it } from 'vitest'
import { plainText } from '../../src/shared/plainText'

describe('plainText', () => {
  const whole = (text: string) => plainText(text, { part: false })

  it('drops the syntax, keeping lines and the space between cells', () => {
    expect(whole('## Results\n\n- **one** and `two`\n\n| a | b |\n|---|---|\n| **1** | [x](https://example.com) |')).toBe(
      'Results\n\none and two\n\na   b\n1   x',
    )
    expect(whole('Run:\n```sh\nls | wc  -l\n```\ndone')).toBe('Run:\nls | wc  -l\ndone')
  })

  it('tells a block still being written from the end of one that began before this part', () => {
    expect(whole('Some **bold**\n```\n**kept**')).toBe('Some bold\n**kept**')
    expect(plainText('**kept**\n```\nSome **bold**', { part: true })).toBe('**kept**\nSome bold')
  })
})
