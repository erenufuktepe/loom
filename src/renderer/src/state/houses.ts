// Spellbook's houses: each one recolours the theme (spell.css, `data-house`) and the wizard duel.
export type HouseId = 'ember' | 'grove' | 'tide' | 'gale'

export interface House {
  id: HouseId
  label: string
  traits: string
  colour: string
  second: string
  crest: string
}

export const HOUSES: House[] = [
  {
    id: 'ember',
    label: 'Ember',
    traits: 'Bold and warm. First through the door.',
    colour: '#b3322b',
    second: '#d9a441',
    crest: 'M12 3c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 2 4 1-2 1-5 1-8z',
  },
  {
    id: 'grove',
    label: 'Grove',
    traits: 'Patient and sharp. Plans three moves ahead.',
    colour: '#2f7a4f',
    second: '#c3ccd2',
    crest: 'M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19l9-9',
  },
  {
    id: 'tide',
    label: 'Tide',
    traits: 'Curious and calm. Reads the docs first.',
    colour: '#2f5fae',
    second: '#c48a4a',
    crest: 'M3 13c3-4 6-4 9 0s6 4 9 0M3 18c3-4 6-4 9 0s6 4 9 0M6 8c3-4 7-4 10-1',
  },
  {
    id: 'gale',
    label: 'Gale',
    traits: 'Steady and kind. Keeps everyone moving.',
    colour: '#e0b93a',
    second: '#2a2622',
    crest: 'M19 4C11 5 6 10 5 19M19 4c-1 7-6 12-14 15M9 11h5M7 15h5',
  },
]

export const DEFAULT_HOUSE: HouseId = 'ember'

// Each house's background, shown as the third swatch on its card.
export const HOUSE_DARK: Record<HouseId, string> = {
  ember: '#1a120d',
  grove: '#0e1612',
  tide: '#0e1220',
  gale: '#16130b',
}

export function isHouseId(value: unknown): value is HouseId {
  return HOUSES.some((house) => house.id === value)
}

export function houseById(id: string | null | undefined): House {
  return HOUSES.find((house) => house.id === id) ?? (HOUSES[0] as House)
}

// Text on a button filled with the house colour: Gale's yellow needs dark ink.
export function houseInk(id: HouseId): string {
  return id === 'gale' ? '#1a1406' : '#fff4dc'
}

export function houseAction(house: House, selected: boolean): string {
  return selected ? '✓ Your house' : `Join ${house.label}`
}

export function hexAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export type HouseKeyAction = { focus: HouseId } | { pick: HouseId } | null

// Keyboard in the house radiogroup: arrows (and Home/End) move focus round the cards, Enter or Space picks.
export function houseKeyAction(current: HouseId, key: string): HouseKeyAction {
  const index = HOUSES.findIndex((house) => house.id === current)
  const at = (i: number) => ({ focus: (HOUSES[(i + HOUSES.length) % HOUSES.length] as House).id })
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return at(index + 1)
    case 'ArrowLeft':
    case 'ArrowUp':
      return at(index - 1)
    case 'Home':
      return at(0)
    case 'End':
      return at(HOUSES.length - 1)
    case 'Enter':
    case ' ':
      return { pick: current }
    default:
      return null
  }
}
