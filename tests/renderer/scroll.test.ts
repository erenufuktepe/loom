import { describe, expect, it } from 'vitest'
import { followsBottom } from '../../src/renderer/src/state/scroll'

describe('followsBottom', () => {
  const at = (scrollTop: number) => ({ scrollHeight: 2000, clientHeight: 500, scrollTop })

  it('jumps to the latest message the first time a conversation fills in, wherever the view is', () => {
    expect(followsBottom(at(0), { firstFill: true })).toBe(true)
  })

  it('after that, follows new messages only when the reader is near the bottom', () => {
    expect(followsBottom(at(1400), { firstFill: false })).toBe(true)
    expect(followsBottom(at(200), { firstFill: false })).toBe(false)
  })
})
