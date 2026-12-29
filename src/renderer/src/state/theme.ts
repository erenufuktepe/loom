import { create } from 'zustand'
import { HOUSES, type HouseId } from './houses'

export type ThemeId = 'modern' | 'hyper' | 'spell' | 'realm'

export interface ThemeOption {
  id: ThemeId
  label: string
}

export const THEMES: ThemeOption[] = [
  { id: 'modern', label: 'Dark Modern' },
  { id: 'hyper', label: 'Hyperspace' },
  { id: 'spell', label: 'Spellbook' },
  { id: 'realm', label: 'Ancient Realm' },
]

export const THEME_KEY = 'loom.theme'
export const HOUSE_KEY = 'loom.house'
export const DEFAULT_THEME: ThemeId = 'modern'
export const DEFAULT_HOUSE: HouseId = 'ember'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
type Root = { dataset: DOMStringMap }

export function readTheme(storage: Storage | undefined): ThemeId {
  const value = storage?.getItem(THEME_KEY)
  return THEMES.some((theme) => theme.id === value) ? (value as ThemeId) : DEFAULT_THEME
}

export function readHouse(storage: Storage | undefined): HouseId {
  const value = storage?.getItem(HOUSE_KEY)
  return HOUSES.some((house) => house.id === value) ? (value as HouseId) : DEFAULT_HOUSE
}

/** A full or blocked localStorage only means the choice lasts until Loom closes. */
function remember(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value)
  } catch {
    // Applied all the same.
  }
}

/** `data-theme` on <html> picks the theme's CSS variables; `data-house` only exists while Spellbook is on. */
export function applyTheme(root: Root | undefined, theme: ThemeId, house: HouseId): void {
  if (!root) return
  root.dataset.theme = theme
  if (theme === 'spell') root.dataset.house = house
  else delete root.dataset.house
}

export interface ThemeState {
  theme: ThemeId
  house: HouseId
  setTheme: (theme: ThemeId) => void
  setHouse: (house: HouseId) => void
}

export function createThemeStore(storage: Storage | undefined, root: Root | undefined) {
  return create<ThemeState>()((set, get) => {
    const theme = readTheme(storage)
    const house = readHouse(storage)
    applyTheme(root, theme, house)
    return {
      theme,
      house,
      setTheme: (next) => {
        remember(storage, THEME_KEY, next)
        applyTheme(root, next, get().house)
        set({ theme: next })
      },
      setHouse: (next) => {
        remember(storage, HOUSE_KEY, next)
        applyTheme(root, get().theme, next)
        set({ house: next })
      },
    }
  })
}

export const useTheme = createThemeStore(globalThis.localStorage, globalThis.document?.documentElement)

/** An animation delay that spreads rows over a 1.2s loop, so neighbours never move in step. */
export function rowDelay(index: number): string {
  return `-${((index * 0.37) % 1.2).toFixed(2)}s`
}
