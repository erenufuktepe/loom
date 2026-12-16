import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PartyWizard } from '../../../../src/renderer/src/components/theme/realm/PartyWizard'
import {
  attachParty,
  partyHue,
  partyPose,
  partyScale,
  spawnConfetti,
  stepConfetti,
  type Confetti,
  type PartyWindow,
} from '../../../../src/renderer/src/components/theme/realm/partyDance'

// A 2D context that accepts every call; gradients come back as the same stub.
function fakeContext() {
  const calls: string[] = []
  const ctx: Record<string, unknown> = new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) =>
        key in target
          ? target[key]
          : (...args: unknown[]) => {
              calls.push(key)
              void args
              return ctx
            },
      set: (target: Record<string, unknown>, key: string, value: unknown) => {
        target[key] = value
        return true
      },
    },
  )
  return { ctx, calls }
}

function fakeCanvas() {
  const { ctx, calls } = fakeContext()
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement
  return { canvas, calls }
}

function fakeWindow(reduced: boolean) {
  const listeners = new Set<() => void>()
  let next = 1
  const pending = new Map<number, (now: number) => void>()
  const win = {
    devicePixelRatio: 2,
    requestAnimationFrame: vi.fn((cb: (now: number) => void) => {
      const id = next++
      pending.set(id, cb)
      return id
    }),
    cancelAnimationFrame: vi.fn((id: number) => void pending.delete(id)),
    matchMedia: () => ({
      matches: reduced,
      addEventListener: (_: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    }),
  }
  const runFrame = (now: number) => {
    const [id, cb] = [...pending][0]!
    pending.delete(id)
    cb(now)
  }
  return { win: win as unknown as PartyWindow & typeof win, pending, listeners, runFrame }
}

describe('party wizard maths', () => {
  it('scales the pixel to the box, never below one', () => {
    expect(partyScale(72, 38)).toBe(2)
    expect(partyScale(84, 44)).toBe(3)
    expect(partyScale(110, 56)).toBe(4)
    expect(partyScale(10, 10)).toBe(1)
  })

  it('fits the hopping wizard and its staff inside every size it is shown at', () => {
    for (const [w, h] of [[72, 38], [84, 44], [110, 56]] as const) {
      const s = partyScale(w, h)
      const ground = h - Math.max(1, Math.round(s * 0.6))
      expect(ground - 11 * s - s * 1.6).toBeGreaterThanOrEqual(0)
      expect(w / 2 + 5.5 * s).toBeLessThanOrEqual(w)
    }
  })

  it('hops and tilts on a 2.2 per second beat', () => {
    expect(partyPose(0, 4)).toEqual({ hop: 0, tilt: 0 })
    const peak = partyPose(0.5 / 2.2, 4)
    expect(peak.hop).toBeCloseTo(6.4)
    expect(peak.tilt).toBeCloseTo(0.16)
    expect(partyPose(1 / 2.2, 4).hop).toBeCloseTo(0)
    expect(partyPose(1.5 / 2.2, 4).tilt).toBeCloseTo(-0.16)
  })

  it('cycles the hue through the colour wheel', () => {
    expect(partyHue(0)).toBe(0)
    expect(partyHue(1)).toBe(160)
    expect(partyHue(3)).toBe(120)
  })

  it('drops confetti on about half the frames, along the top', () => {
    expect(spawnConfetti(100, () => 0.7)).toBeNull()
    const values = [0.1, 0.25, 0.5, 0.5, 0.75]
    const piece = spawnConfetti(100, () => values.shift()!)
    expect(piece).toEqual({ x: 25, y: -2, vx: 0, vy: 27, life: 1.6, age: 0, hue: 270 })
  })

  it('moves confetti and drops spent or fallen pieces', () => {
    const piece: Confetti = { x: 10, y: 0, vx: 2, vy: 20, life: 1.6, age: 0, hue: 0 }
    const [moved] = stepConfetti([piece], 0.5, 50)
    expect(moved).toMatchObject({ x: 11, y: 10, age: 0.5 })
    expect(stepConfetti([{ ...piece, age: 1.5 }], 0.2, 50)).toEqual([])
    expect(stepConfetti([{ ...piece, y: 60 }], 0.1, 50)).toEqual([])
  })
})

describe('attachParty', () => {
  it('sizes the canvas for the pixel ratio and animates until cleaned up', () => {
    const { canvas, calls } = fakeCanvas()
    const { win, pending, listeners, runFrame } = fakeWindow(false)
    const cleanup = attachParty(canvas, 72, 38, win, () => 0.3)
    expect(pending.size).toBe(1)
    runFrame(1000)
    runFrame(1016)
    expect(canvas.width).toBe(144)
    expect(canvas.height).toBe(76)
    expect(calls).toContain('fillRect')
    expect(pending.size).toBe(1)
    expect(listeners.size).toBe(1)
    cleanup()
    expect(win.cancelAnimationFrame).toHaveBeenCalled()
    expect(pending.size).toBe(0)
    expect(listeners.size).toBe(0)
  })

  it('draws one still frame and schedules nothing when reduced motion is asked for', () => {
    const { canvas, calls } = fakeCanvas()
    const { win } = fakeWindow(true)
    const cleanup = attachParty(canvas, 110, 56, win)
    expect(win.requestAnimationFrame).not.toHaveBeenCalled()
    expect(calls.filter((c) => c === 'clearRect')).toHaveLength(1)
    expect(canvas.width).toBe(220)
    cleanup()
  })

  it('restarts when the motion setting changes', () => {
    const { canvas } = fakeCanvas()
    const { win, listeners, pending } = fakeWindow(false)
    attachParty(canvas, 84, 44, win)
    const first = [...pending.keys()][0]
    for (const cb of listeners) cb()
    expect(win.cancelAnimationFrame).toHaveBeenCalledWith(first)
    expect(pending.size).toBe(1)
  })
})

describe('PartyWizard', () => {
  it('renders a labelled canvas at the given size', () => {
    const html = renderToStaticMarkup(createElement(PartyWizard, { width: 84, height: 44 }))
    expect(html).toContain('<canvas')
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="Claude is working"')
    expect(html).toContain('width:84px')
    expect(html).toContain('height:44px')
  })
})
