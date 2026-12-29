import { describe, expect, it } from 'vitest'
import { openingBounds, wasMaximized } from '../../../src/main/window/windowBounds'

const main = { x: 0, y: 0, width: 1920, height: 1040 }
const left = { x: -2560, y: 0, width: 2560, height: 1400 }
const stored = (x: number, y: number, width = 1200, height = 800) => ({ bounds: { x, y, width, height }, maximized: false })

describe('openingBounds', () => {
  it('opens at the default size, centred, the first time or on a value it cannot read', () => {
    for (const value of [null, undefined, 'x', {}, { bounds: { x: 1 } }, { bounds: { x: 0, y: 0, width: NaN, height: 1 } }]) {
      expect(openingBounds(value, [main])).toEqual({ width: 1360, height: 880 })
    }
  })

  it('opens where it was left, on any display', () => {
    expect(openingBounds(stored(100, 50), [main])).toEqual({ x: 100, y: 50, width: 1200, height: 800 })
    expect(openingBounds(stored(-2000, 50), [main, left])).toEqual({ x: -2000, y: 50, width: 1200, height: 800 })
    // Windows puts a window at the left edge a few pixels outside it.
    expect(openingBounds(stored(-7, -7), [main])).toMatchObject({ x: -7, y: -7 })
  })

  it('keeps only the size when its display is gone or its title bar would be out of reach', () => {
    const size = { width: 1200, height: 800 }
    expect(openingBounds(stored(-2000, 50), [main])).toEqual(size)
    expect(openingBounds(stored(1900, 50), [main])).toEqual(size)
    expect(openingBounds(stored(100, -300), [main])).toEqual(size)
    expect(openingBounds(stored(100, 1030), [main])).toEqual(size)
  })

  it('fits a smaller display, and never goes under the minimum size', () => {
    expect(openingBounds(stored(0, 0, 2500, 1390), [main])).toEqual({ x: 0, y: 0, width: 1920, height: 1040 })
    expect(openingBounds(stored(0, 0, 10, 10), [main])).toEqual({ x: 0, y: 0, width: 900, height: 560 })
  })
})

it('remembers a maximized window', () => {
  expect(wasMaximized({ ...stored(0, 0), maximized: true })).toBe(true)
  expect([null, 'x', stored(0, 0)].map(wasMaximized)).toEqual([false, false, false])
})
