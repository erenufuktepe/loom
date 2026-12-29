import { afterEach, describe, expect, it } from 'vitest'
import { readStored, writeStored } from '../../src/renderer/src/state/storage'
import { createThemeStore } from '../../src/renderer/src/state/theme'

const broken = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('QuotaExceededError')
  },
}

describe('localStorage', () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('reads as empty and drops writes when it fails or is absent', () => {
    expect(readStored('k')).toBeNull()
    ;(globalThis as { localStorage?: unknown }).localStorage = broken
    expect(readStored('k')).toBeNull()
    expect(() => writeStored('k', 'v')).not.toThrow()
  })

  it("still changes the theme when it can't be saved", () => {
    const useTheme = createThemeStore({ getItem: () => null, setItem: broken.setItem }, undefined)
    useTheme.getState().setTheme('hyper')
    useTheme.getState().setHouse(useTheme.getState().house)
    expect(useTheme.getState().theme).toBe('hyper')
  })
})
