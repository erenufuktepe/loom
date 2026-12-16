import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HOUSE,
  HOUSE_DARK,
  HOUSES,
  hexAlpha,
  houseAction,
  houseById,
  houseInk,
  houseKeyAction,
  isHouseId,
} from '../../src/renderer/src/state/houses'

const HEX = /^#[0-9a-f]{6}$/

describe('HOUSES', () => {
  it('has the four houses in order, each with a label, traits, colours and a crest', () => {
    expect(HOUSES.map((house) => house.id)).toEqual(['ember', 'grove', 'tide', 'gale'])
    for (const house of HOUSES) {
      expect(house.label).toBe(house.id[0]?.toUpperCase() + house.id.slice(1))
      expect(house.traits.length).toBeGreaterThan(10)
      expect(house.colour).toMatch(HEX)
      expect(house.second).toMatch(HEX)
      expect(house.crest).toMatch(/^M[\d .,a-zA-Z-]+$/)
      expect(HOUSE_DARK[house.id]).toMatch(HEX)
    }
  })

  it('starts on Ember', () => {
    expect(DEFAULT_HOUSE).toBe('ember')
  })
})

describe('houseById', () => {
  it('finds a house', () => {
    expect(houseById('tide').label).toBe('Tide')
  })

  it('falls back to Ember for unknown or missing ids', () => {
    expect(houseById('nope').id).toBe('ember')
    expect(houseById(null).id).toBe('ember')
    expect(houseById(undefined).id).toBe('ember')
  })
})

describe('isHouseId', () => {
  it('accepts only the four ids', () => {
    expect(isHouseId('gale')).toBe(true)
    expect(isHouseId('Gale')).toBe(false)
    expect(isHouseId(3)).toBe(false)
  })
})

describe('labels and colours', () => {
  it('reads "Join <name>" or "✓ Your house"', () => {
    expect(houseAction(houseById('grove'), false)).toBe('Join Grove')
    expect(houseAction(houseById('grove'), true)).toBe('✓ Your house')
  })

  it('uses dark ink on the yellow house only', () => {
    expect(houseInk('gale')).toBe('#1a1406')
    expect(houseInk('ember')).toBe('#fff4dc')
  })

  it('turns a hex colour into rgba', () => {
    expect(hexAlpha('#b3322b', 0.16)).toBe('rgba(179, 50, 43, 0.16)')
  })
})

describe('houseKeyAction', () => {
  it('moves focus with the arrows, wrapping round', () => {
    expect(houseKeyAction('ember', 'ArrowRight')).toEqual({ focus: 'grove' })
    expect(houseKeyAction('ember', 'ArrowDown')).toEqual({ focus: 'grove' })
    expect(houseKeyAction('ember', 'ArrowLeft')).toEqual({ focus: 'gale' })
    expect(houseKeyAction('gale', 'ArrowRight')).toEqual({ focus: 'ember' })
    expect(houseKeyAction('tide', 'ArrowUp')).toEqual({ focus: 'grove' })
  })

  it('jumps to the ends with Home and End', () => {
    expect(houseKeyAction('tide', 'Home')).toEqual({ focus: 'ember' })
    expect(houseKeyAction('grove', 'End')).toEqual({ focus: 'gale' })
  })

  it('picks the focused house with Enter or Space', () => {
    expect(houseKeyAction('tide', 'Enter')).toEqual({ pick: 'tide' })
    expect(houseKeyAction('grove', ' ')).toEqual({ pick: 'grove' })
  })

  it('ignores other keys', () => {
    expect(houseKeyAction('tide', 'a')).toBeNull()
    expect(houseKeyAction('tide', 'Tab')).toBeNull()
  })
})
