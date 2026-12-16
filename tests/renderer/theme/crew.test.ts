import { describe, expect, it, vi } from 'vitest'
import {
  attachCrew,
  crewLook,
  crewPositions,
  crewScale,
  stepBits,
  type CrewWindow,
} from '../../../src/renderer/src/components/theme/crew'

function fakeCanvas() {
  const calls: string[] = []
  const ctx: Record<string, unknown> = new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) =>
        key in target
          ? target[key]
          : () => {
              calls.push(key)
              return ctx
            },
      set: (target: Record<string, unknown>, key: string, value: unknown) => {
        target[key] = value
        return true
      },
    },
  )
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement
  return { canvas, calls }
}

function fakeWindow(reduced = false) {
  const frames: ((now: number) => void)[] = []
  const win: CrewWindow = {
    requestAnimationFrame: (cb) => frames.push(cb),
    cancelAnimationFrame: vi.fn(),
    matchMedia: () => ({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    devicePixelRatio: 2,
  }
  return { win, frames }
}

describe('crew', () => {
  it('gives each theme its figure, the elf in the house colour', () => {
    expect(crewLook('hyper', 'ember').kind).toBe('trooper')
    expect(crewLook('realm', 'ember').kind).toBe('halfling')
    expect(crewLook('modern', 'ember').kind).toBe('dots')
    expect(crewLook('spell', 'tide')).toEqual({ kind: 'elf', accent: '#2f5fae' })
  })

  it('scales figures to fit the box, never below one pixel', () => {
    expect(crewScale('trooper', 3, 280, 84)).toBe(6)
    expect(crewScale('elf', 4, 40, 10)).toBe(1)
    expect(crewScale('dots', 4, 10, 10)).toBe(3)
  })

  it('centres the row of figures', () => {
    const xs = crewPositions('trooper', 2, 100, 2)
    expect(xs).toEqual([26, 54])
  })

  it('ages bits and drops spent ones', () => {
    const bit = { x: 0, y: 0, vx: 10, vy: -10, age: 0, life: 0.5, size: 1, colour: '#fff' }
    expect(stepBits([bit], 0.1)).toEqual([{ ...bit, age: 0.1, x: 1, y: -1 }])
    expect(stepBits([bit], 0.6)).toEqual([])
  })

  it('animates until detached, at the pixel ratio', () => {
    const { canvas, calls } = fakeCanvas()
    const { win, frames } = fakeWindow()
    const detach = attachCrew(canvas, { kind: 'elf', count: 3, accent: '#b3322b', width: 120, height: 40 }, win, () => 0)
    frames.shift()!(0)
    frames.shift()!(16)
    expect(canvas.width).toBe(240)
    expect(calls).toContain('fillRect')
    detach()
    expect(win.cancelAnimationFrame).toHaveBeenCalled()
  })

  it('draws one still frame under reduced motion', () => {
    const { canvas, calls } = fakeCanvas()
    const { win, frames } = fakeWindow(true)
    attachCrew(canvas, { kind: 'halfling', count: 2, accent: '#d8b04a', width: 90, height: 40 }, win)
    expect(frames).toHaveLength(0)
    expect(calls).toContain('fillRect')
  })
})
