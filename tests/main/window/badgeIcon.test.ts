import { expect, it } from 'vitest'
import { BADGE_SIZE, badgeBitmap } from '../../../src/main/window/badgeIcon'

const pixel = (image: Buffer, x: number, y: number) => [...image.subarray((y * BADGE_SIZE + x) * 4, (y * BADGE_SIZE + x) * 4 + 4)]

it('draws an amber disc on a clear background with the count in dark ink', () => {
  const one = badgeBitmap(1)
  expect(one).toHaveLength(BADGE_SIZE * BADGE_SIZE * 4)
  expect(pixel(one, 0, 0)).toEqual([0, 0, 0, 0])
  expect(pixel(one, 4, 16)).toEqual([0x4b, 0xb8, 0xf2, 255])
  expect(pixel(one, 16, 16)).toEqual([0x07, 0x14, 0x1b, 255])
})

it('shows 9+ from ten on', () => {
  expect(badgeBitmap(10).equals(badgeBitmap(9))).toBe(false)
  expect(badgeBitmap(10).equals(badgeBitmap(120))).toBe(true)
})
