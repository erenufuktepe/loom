import { describe, expect, it } from 'vitest'
import { followsAfterScroll } from '../../src/renderer/src/state/scroll'

describe('followsAfterScroll', () => {
  const at = (scrollTop: number) => ({ scrollHeight: 2000, clientHeight: 500, scrollTop })

  it('follows at the end, and once you come back near it', () => {
    expect(followsAfterScroll(at(1500), 1400)).toBe(true)
    expect(followsAfterScroll(at(1400), 1200)).toBe(true)
    expect(followsAfterScroll(at(1400), 1400)).toBe(true)
  })

  it('stops at the first step up, however small', () => {
    expect(followsAfterScroll(at(1480), 1500)).toBe(false)
  })

  it('still follows when the end came up to the view because the text got shorter', () => {
    expect(followsAfterScroll(at(1500), 1560)).toBe(true)
    expect(followsAfterScroll(at(1499.2), 1560)).toBe(true)
  })

  it('does not follow while older messages are read', () => {
    expect(followsAfterScroll(at(200), 100)).toBe(false)
  })
})
