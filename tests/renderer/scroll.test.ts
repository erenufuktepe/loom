import { describe, expect, it } from 'vitest'
import { nearBottom } from '../../src/renderer/src/state/scroll'

describe('nearBottom', () => {
  const at = (scrollTop: number) => ({ scrollHeight: 2000, clientHeight: 500, scrollTop })

  it('is true at the end and a little above it', () => {
    expect(nearBottom(at(1500))).toBe(true)
    expect(nearBottom(at(1400))).toBe(true)
  })

  it('is false while reading older messages', () => {
    expect(nearBottom(at(200))).toBe(false)
  })
})
