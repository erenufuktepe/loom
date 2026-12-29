import { describe, expect, it } from 'vitest'
import { clampShare, DEFAULT_SHARE, readShare, shareAfterKey } from '../../src/renderer/src/state/split'

describe('the Work pane split', () => {
  it('leaves both sides room', () => {
    expect(clampShare(90, 2000)).toBe(78)
    expect(clampShare(5, 2000)).toBe(25)
    expect(clampShare(70, 800)).toBe(60)
    expect(clampShare(10, 800)).toBe(40)
  })

  it('moves the line with the arrows, and Enter resets it', () => {
    expect(shareAfterKey('ArrowLeft', 50, 2000)).toBe(52)
    expect(shareAfterKey('ArrowRight', 50, 2000)).toBe(48)
    expect(shareAfterKey('Home', 50, 2000)).toBe(78)
    expect(shareAfterKey('End', 50, 2000)).toBe(25)
    expect(shareAfterKey('Enter', 30, 2000)).toBe(DEFAULT_SHARE)
    expect(shareAfterKey('a', 50, 2000)).toBeNull()
  })

  it('reads a stored share, or the default', () => {
    expect(readShare('60.5')).toBe(60.5)
    for (const bad of [null, '', 'wide', '99']) expect(readShare(bad)).toBe(DEFAULT_SHARE)
  })
})
