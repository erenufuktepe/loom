import { describe, expect, it } from 'vitest'
import {
  applyTheme,
  createThemeStore,
  HOUSE_KEY,
  readHouse,
  readTheme,
  rowDelay,
  THEME_KEY,
  THEMES,
} from '../../src/renderer/src/state/theme'

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

const fakeRoot = () => ({ dataset: {} as DOMStringMap })

describe('readTheme / readHouse', () => {
  it('defaults to Dark Modern and the ember house, also for unknown values', () => {
    expect(readTheme(memoryStorage())).toBe('modern')
    expect(readTheme(undefined)).toBe('modern')
    expect(readTheme(memoryStorage({ [THEME_KEY]: 'neon' }))).toBe('modern')
    expect(readHouse(memoryStorage())).toBe('ember')
    expect(readHouse(memoryStorage({ [HOUSE_KEY]: 'moon' }))).toBe('ember')
  })

  it('reads every stored theme and house', () => {
    for (const { id } of THEMES) expect(readTheme(memoryStorage({ [THEME_KEY]: id }))).toBe(id)
    expect(readHouse(memoryStorage({ [HOUSE_KEY]: 'tide' }))).toBe('tide')
  })

  it('offers the four themes, Dark Modern first', () => {
    expect(THEMES.map((theme) => theme.id)).toEqual(['modern', 'hyper', 'spell', 'realm'])
  })
})

describe('applyTheme', () => {
  it('sets data-theme, and data-house only for Spellbook', () => {
    const root = fakeRoot()
    applyTheme(root, 'spell', 'grove')
    expect(root.dataset).toEqual({ theme: 'spell', house: 'grove' })
    applyTheme(root, 'hyper', 'grove')
    expect(root.dataset).toEqual({ theme: 'hyper' })
    applyTheme(root, 'realm', 'grove')
    expect(root.dataset).toEqual({ theme: 'realm' })
  })
})

describe('createThemeStore', () => {
  it('applies the stored theme on startup', () => {
    const root = fakeRoot()
    const store = createThemeStore(memoryStorage({ [THEME_KEY]: 'spell', [HOUSE_KEY]: 'gale' }), root)
    expect(store.getState()).toMatchObject({ theme: 'spell', house: 'gale' })
    expect(root.dataset).toEqual({ theme: 'spell', house: 'gale' })
  })

  it('starts on Dark Modern with nothing stored', () => {
    const root = fakeRoot()
    expect(createThemeStore(memoryStorage(), root).getState().theme).toBe('modern')
    expect(root.dataset).toEqual({ theme: 'modern' })
  })

  it('stores and applies a new theme and house', () => {
    const storage = memoryStorage()
    const root = fakeRoot()
    const store = createThemeStore(storage, root)
    store.getState().setHouse('tide')
    expect(root.dataset).toEqual({ theme: 'modern' })
    store.getState().setTheme('spell')
    expect(root.dataset).toEqual({ theme: 'spell', house: 'tide' })
    store.getState().setTheme('hyper')
    expect(root.dataset).toEqual({ theme: 'hyper' })
    expect(storage.items.get(THEME_KEY)).toBe('hyper')
    expect(storage.items.get(HOUSE_KEY)).toBe('tide')
    expect(store.getState()).toMatchObject({ theme: 'hyper', house: 'tide' })
  })
})

describe('rowDelay', () => {
  it('gives neighbouring rows different negative offsets within the loop', () => {
    const delays = [0, 1, 2, 3].map(rowDelay)
    expect(delays[0]).toBe('-0.00s')
    expect(new Set(delays).size).toBe(4)
    for (const delay of delays) expect(Math.abs(parseFloat(delay))).toBeLessThan(1.2)
  })
})
