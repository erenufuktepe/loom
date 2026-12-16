import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WizardDuel } from '../../src/renderer/src/components/theme/spell/WizardDuel'
import {
  DEFAULT_COLOURS,
  STILL_TIME,
  drawDuel,
  duelLayout,
  duelScale,
  meetingPoint,
  mountDuel,
  spawnSparks,
  stepSparks,
  wandTip,
  type DuelEnv,
} from '../../src/renderer/src/components/theme/spell/duelGeometry'

// A 2D context that records what was drawn.
function fakeContext() {
  const calls: { name: string; args: unknown[]; fillStyle?: unknown }[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'calls') return calls
      return (...args: unknown[]) => {
        calls.push({ name: key, args, fillStyle: target.fillStyle })
        if (key === 'createRadialGradient') return { addColorStop() {} }
        return undefined
      }
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

function fakeCanvas() {
  const { ctx, calls } = fakeContext()
  return { canvas: { width: 300, height: 150, getContext: () => ctx }, calls }
}

function fakeEnv(reduced = false) {
  let next = 1
  const pending = new Map<number, (now: number) => void>()
  const cancelled: number[] = []
  const listeners = { motion: new Set<() => void>(), colours: new Set<() => void>() }
  let colours = DEFAULT_COLOURS
  const env: DuelEnv = {
    requestFrame: (tick) => {
      pending.set(next, tick)
      return next++
    },
    cancelFrame: (id) => {
      cancelled.push(id)
      pending.delete(id)
    },
    now: () => 1000,
    pixelRatio: () => 1.5,
    reducedMotion: () => reduced,
    onMotionChange: (cb) => {
      listeners.motion.add(cb)
      return () => listeners.motion.delete(cb)
    },
    readColours: () => colours,
    onColoursChange: (cb) => {
      listeners.colours.add(cb)
      return () => listeners.colours.delete(cb)
    },
    random: () => 0.5,
  }
  const runFrame = (now: number) => {
    const [id, tick] = [...pending][0] ?? []
    if (!id || !tick) throw new Error('no frame pending')
    pending.delete(id)
    tick(now)
  }
  return {
    env,
    pending,
    cancelled,
    listeners,
    runFrame,
    setReduced: (value: boolean) => (reduced = value),
    setColours: (value: typeof colours) => (colours = value),
  }
}

describe('duel geometry', () => {
  it('scales the pixel size to the box, at least 1', () => {
    expect(duelScale(72, 38)).toBe(2)
    expect(duelScale(84, 44)).toBe(2)
    expect(duelScale(110, 56)).toBe(3)
    expect(duelScale(240, 110)).toBe(7)
    expect(duelScale(10, 5)).toBe(1)
  })

  it('drifts the meeting point around the middle, within the gap', () => {
    expect(meetingPoint(0)).toBe(0.5)
    for (let t = 0; t < 20; t += 0.1) {
      expect(meetingPoint(t)).toBeGreaterThanOrEqual(0.22)
      expect(meetingPoint(t)).toBeLessThanOrEqual(0.78)
    }
  })

  it('puts the wand tips up and towards the other wizard', () => {
    const right = wandTip(0, 30, 2, 1)
    expect(right.x).toBeCloseTo(27.2)
    expect(right.y).toBeCloseTo(16.8)
    const left = wandTip(50, 30, 2, -1)
    expect(left.x).toBeCloseTo(44.8)
    expect(left.y).toBeCloseTo(16.8)
  })

  it.each([
    [72, 38],
    [84, 44],
    [110, 56],
  ])('keeps both wizards, hats and the beams inside %ix%i', (w, h) => {
    for (let t = 0; t < 10; t += 0.05) {
      const d = duelLayout(w, h, t)
      expect(d.left.x).toBeGreaterThanOrEqual(0)
      expect(d.right.x + 11 * d.s).toBeLessThanOrEqual(w)
      expect(d.left.x + 11 * d.s).toBeLessThan(d.right.x)
      expect(Math.min(d.left.y, d.right.y) - 11 * d.s).toBeGreaterThanOrEqual(0)
      expect(Math.max(d.left.y, d.right.y)).toBeLessThanOrEqual(h)
      expect(d.leftTip.x).toBeLessThan(d.rightTip.x)
      expect(d.meet.x).toBeGreaterThan(d.leftTip.x)
      expect(d.meet.x).toBeLessThan(d.rightTip.x)
    }
  })

  it('pushes the losing wizard back as the meeting point nears them', () => {
    const at = (m: number) => {
      // Find a t whose meeting point is on the given side.
      for (let t = 0; t < 10; t += 0.01) if (m > 0.5 ? meetingPoint(t) > 0.7 : meetingPoint(t) < 0.3) return t
      throw new Error('never got there')
    }
    const centre = duelLayout(110, 56, 0)
    const pushRight = duelLayout(110, 56, at(0.8))
    const pushLeft = duelLayout(110, 56, at(0.2))
    expect(pushRight.right.x).toBeGreaterThan(centre.right.x)
    expect(pushRight.left.x).toBe(centre.left.x)
    expect(pushLeft.left.x).toBeLessThan(centre.left.x)
    expect(pushLeft.right.x).toBe(centre.right.x)
  })
})

describe('sparks', () => {
  it('spawns two at the meeting point from the injected random', () => {
    const sparks = spawnSparks({ x: 10, y: 20 }, 3, DEFAULT_COLOURS, () => 0)
    expect(sparks).toHaveLength(2)
    expect(sparks[0]).toEqual({ x: 10, y: 20, vx: 20, vy: -10, life: 0.35, age: 0, colour: DEFAULT_COLOURS.b })
    expect(sparks[1]?.colour).toBe('#ffffff')
    const late = spawnSparks({ x: 0, y: 0 }, 3, DEFAULT_COLOURS, () => 0.5)
    expect(late.map((p) => p.colour)).toEqual([DEFAULT_COLOURS.a, DEFAULT_COLOURS.b])
    expect(late[0]?.life).toBeCloseTo(0.5)
  })

  it('moves, ages and drops sparks without changing the old ones', () => {
    const start = [{ x: 0, y: 0, vx: 10, vy: -10, life: 0.3, age: 0, colour: '#fff' }]
    const one = stepSparks(start, 0.1)
    expect(one[0]).toMatchObject({ x: 1, y: -1, vy: -4, age: 0.1 })
    expect(start[0]?.age).toBe(0)
    expect(stepSparks(one, 0.25)).toEqual([])
  })
})

describe('drawDuel', () => {
  it('clears, draws two wizards in the house colours and adds sparks while moving', () => {
    const { ctx, calls } = fakeContext()
    const colours = { a: '#111111', b: '#222222', hat: '#333333' }
    const sparks = drawDuel(ctx, 84, 44, 1, 0.016, colours, [], () => 0.5)
    expect(calls[0]?.name).toBe('clearRect')
    const filled = new Set(calls.filter((c) => c.name === 'fillRect').map((c) => c.fillStyle))
    expect(filled).toContain('#d97757')
    expect(filled).toContain('#333333')
    expect(filled).toContain('#111111')
    expect(filled).toContain('#222222')
    expect(sparks).toHaveLength(2)
    expect(drawDuel(ctx, 84, 44, 1, 0, colours, [], () => 0.5)).toEqual([])
  })
})

describe('mountDuel', () => {
  it('sizes the canvas for the pixel ratio and animates until stopped', () => {
    const { canvas, calls } = fakeCanvas()
    const fake = fakeEnv()
    const stop = mountDuel(canvas, 72, 38, fake.env)
    expect(fake.pending.size).toBe(1)
    fake.runFrame(1016)
    fake.runFrame(1032)
    expect(canvas.width).toBe(108)
    expect(canvas.height).toBe(57)
    expect(calls.find((c) => c.name === 'setTransform')?.args).toEqual([1.5, 0, 0, 1.5, 0, 0])
    expect(fake.pending.size).toBe(1)
    const [frame] = [...fake.pending.keys()]
    stop()
    expect(fake.cancelled).toContain(frame)
    expect(fake.pending.size).toBe(0)
    expect(fake.listeners.motion.size).toBe(0)
    expect(fake.listeners.colours.size).toBe(0)
  })

  it('draws one still frame and asks for no frames with reduced motion', () => {
    const { canvas, calls } = fakeCanvas()
    const fake = fakeEnv(true)
    const stop = mountDuel(canvas, 110, 56, fake.env)
    expect(fake.pending.size).toBe(0)
    expect(calls.filter((c) => c.name === 'clearRect')).toHaveLength(1)
    const reference = fakeContext()
    drawDuel(reference.ctx, 110, 56, STILL_TIME, 0, DEFAULT_COLOURS, [])
    expect(calls.filter((c) => c.name !== 'setTransform').map((c) => c.args)).toEqual(
      reference.calls.map((c) => c.args),
    )
    stop()
  })

  it('switches between moving and still when the setting changes', () => {
    const { canvas } = fakeCanvas()
    const fake = fakeEnv()
    const stop = mountDuel(canvas, 72, 38, fake.env)
    fake.setReduced(true)
    for (const cb of fake.listeners.motion) cb()
    expect(fake.pending.size).toBe(0)
    fake.setReduced(false)
    for (const cb of fake.listeners.motion) cb()
    expect(fake.pending.size).toBe(1)
    stop()
  })

  it('picks up new house colours, redrawing the still frame', () => {
    const { canvas, calls } = fakeCanvas()
    const fake = fakeEnv(true)
    const stop = mountDuel(canvas, 72, 38, fake.env)
    fake.setColours({ a: '#aaaaaa', b: '#bbbbbb', hat: '#cccccc' })
    for (const cb of fake.listeners.colours) cb()
    expect(calls.filter((c) => c.name === 'fillRect').map((c) => c.fillStyle)).toContain('#cccccc')
    stop()
  })
})

describe('WizardDuel', () => {
  it('renders a sized canvas labelled for screen readers', () => {
    const html = renderToStaticMarkup(createElement(WizardDuel, { width: 84, height: 44 }))
    expect(html).toContain('<canvas')
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="Claude is working"')
    expect(html).toContain('width:84px;height:44px')
  })
})
