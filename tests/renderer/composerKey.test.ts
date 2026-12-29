import { describe, expect, it } from 'vitest'
import { composerKey } from '../../src/renderer/src/state/composerKey'

const key = (key: string, more: { shiftKey?: boolean; isComposing?: boolean } = {}) => ({
  key,
  shiftKey: false,
  isComposing: false,
  ...more,
})

describe('composerKey', () => {
  it('accepts the suggestion on Tab, only while one shows', () => {
    expect(composerKey(key('Tab'), true)).toBe('accept')
    expect(composerKey(key('Tab'), false)).toBeNull()
    expect(composerKey(key('Tab', { shiftKey: true }), true)).toBeNull()
  })

  it('sends on Enter; Shift+Enter adds a line', () => {
    expect(composerKey(key('Enter'), false)).toBe('send')
    expect(composerKey(key('Enter', { shiftKey: true }), false)).toBeNull()
  })

  it('goes up to an approval only from an empty box with one waiting', () => {
    expect(composerKey(key('ArrowUp'), false, true)).toBe('answer')
    expect(composerKey(key('ArrowUp'), false)).toBeNull()
    expect(composerKey(key('ArrowUp', { shiftKey: true }), false, true)).toBeNull()
  })

  it('leaves Tab and Enter to the input method while it composes', () => {
    expect(composerKey(key('Tab', { isComposing: true }), true)).toBeNull()
    expect(composerKey(key('Enter', { isComposing: true }), false)).toBeNull()
  })
})
