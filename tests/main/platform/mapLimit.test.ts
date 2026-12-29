import { describe, expect, it } from 'vitest'
import { mapLimit } from '../../../src/main/platform/mapLimit'

describe('mapLimit', () => {
  it('keeps the order and never runs more than the limit at once', async () => {
    let running = 0
    let most = 0
    const doubled = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, n))
      running--
      return n * 2
    })
    expect(doubled).toEqual([10, 2, 8, 4, 6])
    expect(most).toBe(2)
  })

  it('rejects when one fails, and handles an empty list', async () => {
    await expect(mapLimit([1, 2], 2, () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await expect(mapLimit([], 4, () => Promise.resolve(1))).resolves.toEqual([])
  })
})
