import { describe, expect, it } from 'vitest'
import { keysText, shortcutOf } from '../../src/renderer/src/state/shortcuts'

const press = (key: string, patch: Partial<KeyboardEvent> = {}) =>
  ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...patch }) as KeyboardEvent
const ctrl = { ctrlKey: true }
const cmd = { metaKey: true }

describe('shortcutOf', () => {
  it('knows the app shortcuts', () => {
    const id = (key: string, patch: Partial<KeyboardEvent> = {}) => shortcutOf(press(key, { ...ctrl, ...patch }), false)?.id
    expect(id('p')).toBe('palette')
    expect(id('P', { shiftKey: true })).toBe('palette')
    expect(id('n')).toBe('new-chat')
    expect(id('j')).toBe('needs-you')
    expect(id('H', { shiftKey: true })).toBe('home')
    expect(id('k')).toBe('chats')
    expect(id('w')).toBe('close-tab')
    expect(id('b')).toBe('sidebar')
    expect(id('Tab')).toBe('next-tab')
    expect(id('Tab', { shiftKey: true })).toBe('previous-tab')
  })

  it('needs exactly its modifiers', () => {
    expect(shortcutOf(press('p'), false)).toBeNull()
    expect(shortcutOf(press('Tab'), false)).toBeNull()
    expect(shortcutOf(press('W', { ...ctrl, shiftKey: true }), false)).toBeNull()
    expect(shortcutOf(press('h', ctrl), false)).toBeNull()
    expect(shortcutOf(press('K', { ...ctrl, shiftKey: true }), false)).toBeNull()
    expect(shortcutOf(press('w', { ...ctrl, ...cmd }), false)).toBeNull()
  })

  it('never fires while AltGr types a character', () => {
    for (const key of ['w', 'h', 'p', '1', 'Tab']) {
      expect(shortcutOf(press(key, { ...ctrl, altKey: true }), false)).toBeNull()
      expect(shortcutOf(press(key, { ...ctrl, getModifierState: (name) => name === 'AltGraph' }), false)).toBeNull()
    }
  })

  it('uses Cmd on macOS, where Ctrl+letter edits text, but Ctrl+Tab on both', () => {
    expect(shortcutOf(press('k', cmd), true)?.id).toBe('chats')
    expect(shortcutOf(press('k', ctrl), true)).toBeNull()
    expect(shortcutOf(press('k', cmd), false)).toBeNull()
    expect(shortcutOf(press('Tab', ctrl), true)?.id).toBe('next-tab')
    expect(shortcutOf(press('Tab', cmd), true)).toBeNull()
  })

  it('reads the digit by its place, so keyboards that need Shift for digits work too', () => {
    expect(shortcutOf(press('3', { ...ctrl, code: 'Digit3' }), false)).toEqual({ id: 'tab-number', digit: 3 })
    expect(shortcutOf(press('"', { ...ctrl, code: 'Digit3' }), false)).toEqual({ id: 'tab-number', digit: 3 })
    expect(shortcutOf(press('9', { ...ctrl, code: 'Numpad9' }), false)).toEqual({ id: 'tab-number', digit: 9 })
    expect(shortcutOf(press('0', { ...ctrl, code: 'Digit0' }), false)).toBeNull()
    expect(shortcutOf(press('!', { ...ctrl, shiftKey: true, code: 'Digit1' }), false)).toBeNull()
  })

  it('reads letters by what they type, and by place only without Latin letters', () => {
    expect(shortcutOf(press('w', { ...ctrl, code: 'KeyZ' }), false)?.id).toBe('close-tab')
    expect(shortcutOf(press('з', { ...ctrl, code: 'KeyP' }), false)?.id).toBe('palette')
  })
})

describe('keysText', () => {
  it('writes keys as the system does', () => {
    expect(keysText('Mod+Shift+H', false)).toBe('Ctrl+Shift+H')
    expect(keysText('Mod+Shift+H', true)).toBe('⇧⌘H')
    expect(keysText('Ctrl+Tab', true)).toBe('⌃Tab')
    expect(keysText('Alt+F5', false)).toBe('Alt+F5')
  })
})
