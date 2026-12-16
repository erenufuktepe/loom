import { describe, expect, it } from 'vitest'
import {
  BLADE,
  crossing,
  EASE,
  fighters,
  hexA,
  HILT,
  impactsBetween,
  KEYS,
  LOOP,
  pose,
  TAU,
} from '../../src/renderer/src/components/theme/hyper/duel'

describe('EASE', () => {
  it('runs from 0 to 1 for every curve', () => {
    for (const ease of Object.values(EASE)) {
      expect(ease(0)).toBeCloseTo(0)
      expect(ease(1)).toBeCloseTo(1)
    }
    expect(EASE.io(0.5)).toBeCloseTo(0.5)
  })
})

describe('KEYS', () => {
  it('are in time order and span the loop', () => {
    const times = KEYS.map((key) => key[0])
    expect([...times].sort((a, b) => a - b)).toEqual(times)
    expect(times[0]).toBe(0)
    expect(times.at(-1)).toBe(LOOP)
  })
})

describe('pose', () => {
  it('starts on guard, with both blades raised the same way', () => {
    const p = pose(0)
    expect(p.aL).toBe(10)
    expect(p.aR).toBe(10)
    expect(p.dxL).toBe(0)
    expect(p.rotL).toBeCloseTo(0)
  })

  it('lands on a key exactly at its time', () => {
    const p = pose(0.7)
    expect(p.aL).toBeCloseTo(38)
    expect(p.aR).toBeCloseTo(36)
    expect(p.dxL).toBeCloseTo(9)
  })

  it('turns the hero once during the spin attack and not after', () => {
    expect(pose(3.5).rotL - pose(3.5).leanL).toBeCloseTo(0)
    expect(pose(4.2).rotL - pose(4.2).leanL).toBeCloseTo(TAU)
  })

  it('jitters the blades while they are locked', () => {
    const smooth = (t: number) => {
      const a = KEYS.find((key) => key[0] === 4.4)!
      const b = KEYS.find((key) => key[0] === 5.4)!
      return a[1] + (b[1] - a[1]) * EASE.io((t - a[0]) / (b[0] - a[0]))
    }
    expect(Math.abs(pose(4.9).aL - smooth(4.9))).toBeGreaterThan(0.01)
  })

  it('walks only while stepping', () => {
    expect(pose(6.9).walkL).toBe(false)
    expect(pose(0.3).walkL).toBe(true)
  })
})

describe('fighters', () => {
  it('puts the hero left facing right and the rival right facing left, blades of the given length', () => {
    const [hero, rival] = fighters(pose(0))
    expect(hero.side).toBe(1)
    expect(rival.side).toBe(-1)
    expect(hero.c.x).toBeLessThan(rival.c.x)
    expect(Math.hypot(hero.tip.x - hero.pivot.x, hero.tip.y - hero.pivot.y)).toBeCloseTo(HILT + BLADE)
    const [shortHero] = fighters(pose(0), 10)
    expect(Math.hypot(shortHero.tip.x - shortHero.base.x, shortHero.tip.y - shortHero.base.y)).toBeCloseTo(10)
  })

  it('mirrors the two fighters in the guard pose', () => {
    const [hero, rival] = fighters(pose(0))
    expect(hero.dir.x).toBeCloseTo(-rival.dir.x)
    expect(hero.dir.y).toBeCloseTo(rival.dir.y)
  })
})

describe('crossing', () => {
  it('finds where locked blades meet, between both fighters', () => {
    const [hero, rival] = fighters(pose(4.9))
    const at = crossing(hero, rival)
    expect(at.x).toBeGreaterThan(hero.c.x)
    expect(at.x).toBeLessThan(rival.c.x)
  })

  it('falls back to halfway between the tips when the blades miss', () => {
    const [hero, rival] = fighters(pose(0))
    const at = crossing(hero, rival)
    expect(at.x).toBeCloseTo((hero.tip.x + rival.tip.x) / 2)
    expect(at.y).toBeCloseTo((hero.tip.y + rival.tip.y) / 2)
  })
})

describe('impactsBetween', () => {
  it('lists the clashes passed since the last frame, also across the loop end', () => {
    expect(impactsBetween(0.6, 0.75)).toEqual([1])
    expect(impactsBetween(0.75, 0.9)).toEqual([])
    expect(impactsBetween(7.1, 0.75)).toEqual([1])
    expect(impactsBetween(5.6, 5.8)).toEqual([1.8])
  })
})

describe('hexA', () => {
  it('turns hex colours into rgba and leaves anything else alone', () => {
    expect(hexA('#4aa8ff', 0.5)).toBe('rgba(74,168,255,0.5)')
    expect(hexA('#fff', 1)).toBe('rgba(255,255,255,1)')
    expect(hexA('rgb(1,2,3)', 1)).toBe('rgb(1,2,3)')
  })
})
