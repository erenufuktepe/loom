import { describe, expect, it } from 'vitest'
import { mayTakeFocus } from '../../src/renderer/src/state/focus'

/** An element that is inside `place`. */
const inside = (place: string) => ({
  closest: (selector: string) => (selector.split(', ').includes(place) ? {} : null),
}) as unknown as Element

describe('mayTakeFocus', () => {
  it('leaves dialogs, the find bar, menus, editors and fields alone', () => {
    for (const place of ['dialog[open]', '.find-bar', '[role="menu"]', '.cm-editor', 'input']) {
      expect(mayTakeFocus(inside(place))).toBe(false)
    }
    expect(mayTakeFocus(inside('button'))).toBe(true)
    expect(mayTakeFocus(null)).toBe(true)
  })
})
