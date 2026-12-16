// The subagent crew: one small figure per running subagent, built on Claude's pixel mascot.
// trooper (Hyperspace) marches, elf (Spellbook) does chores, halfling (Ancient Realm) parties, dots (Dark Modern) pulse.

import { HOUSES, type HouseId } from '../../state/houses'
import type { ThemeId } from '../../state/theme'

export type CrewKind = 'trooper' | 'elf' | 'halfling' | 'dots'

/** Which figure a theme draws for a subagent, and its accent: the visor lenses, the apron stripe, the dots. */
export function crewLook(theme: ThemeId, house: HouseId): { kind: CrewKind; accent: string } {
  switch (theme) {
    case 'hyper':
      return { kind: 'trooper', accent: '#5cb8ff' }
    case 'spell':
      return { kind: 'elf', accent: HOUSES.find((h) => h.id === house)?.colour ?? HOUSES[0]!.colour }
    case 'realm':
      return { kind: 'halfling', accent: '#d8b04a' }
    case 'modern':
      return { kind: 'dots', accent: '#3794ff' }
  }
}

const CLAY = '#d97757'
const EYE = '#1b1410'
const HEAD = [[2, 8], [2, 2, 4, 6, 8, 8]]
const TORSO = [[2, 8], [2, 8]]
const LEGS = [2, 4, 6, 8]
/** Columns each figure takes; the elf's broom and pot stick out to the side. */
const CELL: Record<CrewKind, number> = { trooper: 14, elf: 19, halfling: 15, dots: 6 }
/** Rows each kind needs above the ground: helmets, books held overhead, raised mugs and bunting. */
const ROWS: Record<CrewKind, number> = { trooper: 13, elf: 14, halfling: 17, dots: 8 }
const DOT_SCALE = 3
export const STILL_TIME = 0.3

/** Dust, bubbles and confetti; drawn as small squares. */
export interface Bit {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  colour: string
}

/** Size of one mascot pixel in CSS pixels, so `count` figures fit the box. */
export function crewScale(kind: CrewKind, count: number, width: number, height: number): number {
  if (kind === 'dots') return DOT_SCALE
  return Math.max(1, Math.floor(Math.min(height / ROWS[kind], width / (Math.max(1, count) * CELL[kind]))))
}

/** Where each figure's left edge goes: the row is centred in the box. */
export function crewPositions(kind: CrewKind, count: number, width: number, s: number): number[] {
  const cell = CELL[kind] * s
  const inset = kind === 'elf' ? 3 * s : kind === 'dots' ? 0 : 2 * s
  const left = Math.round((width - count * cell) / 2) + inset
  return Array.from({ length: count }, (_, i) => left + i * cell)
}

type Pen = (c: number, r: number, colour: string, w?: number, h?: number) => void

// Column c, row r of a figure whose feet are at (x, y): rows 0-6 are the mascot, 7 the ground. dir -1 mirrors it.
function pen(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, dir = 1): Pen {
  return (c, r, colour, w = 1, h = 1) => {
    const cx = dir > 0 ? c : 10 - c - (w - 1)
    ctx.fillStyle = colour
    ctx.fillRect(Math.round(x + cx * s), Math.round(y + (r - 7) * s), Math.ceil(w * s), Math.ceil(h * s))
  }
}

function spans(p: Pen, rows: number[][], top: number, colour: string): void {
  rows.forEach((row, i) => {
    for (let k = 0; k + 1 < row.length; k += 2) p(row[k]!, top + i, colour, row[k + 1]! - row[k]! + 1)
  })
}

function line(ctx: CanvasRenderingContext2D, s: number, colour: string, from: [number, number], to: [number, number]): void {
  ctx.strokeStyle = colour
  ctx.lineWidth = Math.max(1, s * 0.6)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(from[0], from[1])
  ctx.lineTo(to[0], to[1])
  ctx.stroke()
}

// White armour marching on the spot: helmet, dark visor with lit lenses, alternate legs lifted.
function trooper(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, i: number, accent: string): void {
  const step = Math.floor(t * 4 + (i % 2) * 0.5) % 2
  const p = pen(ctx, x, y - (step ? 0 : s * 0.5), s)
  const WHITE = '#eef1f5'
  const SHADE = '#b7bec9'
  const DARK = '#1a1d24'
  for (const c of LEGS) {
    const up = (c === 2 || c === 6) === (step === 0)
    p(c, 5, WHITE)
    if (!up) p(c, 6, DARK)
  }
  spans(p, TORSO, 3, WHITE)
  p(2, 4, DARK, 7)
  p(5, 4, SHADE)
  p(0, 2, WHITE, 11)
  p(0, 2, SHADE)
  p(10, 2, SHADE)
  p(3, -2, WHITE, 5)
  p(2, -1, WHITE, 7)
  p(2, 0, WHITE, 7)
  p(5, -2, SHADE)
  p(2, 1, DARK, 7)
  p(3, 1, accent)
  p(7, 1, accent)
}

// Big-eared helper in an apron striped in the house colour; chores take turns: sweeping, books, stirring.
function elf(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, i: number, accent: string, spawn: (bit: Bit) => void): void {
  const bob = Math.abs(Math.sin(t * 3 + i)) * s * 0.6
  const top = y - bob
  const p = pen(ctx, x, top, s)
  const EAR = '#e8957a'
  for (const c of LEGS) p(c, 5, CLAY, 1, 2)
  spans(p, TORSO, 3, CLAY)
  p(3, 3, '#efe6cf', 5, 2)
  p(3, 4, accent, 5)
  spans(p, HEAD, 0, CLAY)
  p(3, 0, '#d6efb4')
  p(7, 0, '#d6efb4')
  p(3, 1, EYE)
  p(7, 1, EYE)
  p(-1, 0, EAR, 3)
  p(-2, -1, EAR, 2)
  p(-3, -2, EAR)
  p(9, 0, EAR, 3)
  p(11, -1, EAR, 2)
  p(13, -2, EAR)
  const sx = (c: number) => x + c * s
  const sy = (r: number) => top + (r - 7) * s
  const chore = i % 3
  if (chore === 1) {
    // Hands up, balancing a wobbling stack of books.
    p(1, -1, CLAY, 1, 3)
    p(9, -1, CLAY, 1, 3)
    const sway = Math.sin(t * 2.4 + i) * s * 0.8
    ;['#7c1d1b', '#2f5fae', '#2f7a4f'].forEach((colour, k) => {
      const bx = sx(1) + (sway * (k + 1)) / 3 + (k % 2) * s * 0.5
      ctx.fillStyle = colour
      ctx.fillRect(Math.round(bx), Math.round(sy(-3 - k * 1.2)), Math.round(9 * s), Math.ceil(s * 1.1))
      ctx.fillStyle = '#f2e7cc'
      ctx.fillRect(Math.round(bx + 8.4 * s), Math.round(sy(-3 - k * 1.2) + s * 0.2), Math.ceil(s * 0.4), Math.ceil(s * 0.7))
    })
    return
  }
  p(0, 2, CLAY, 11)
  const hand: [number, number] = [sx(10.5), sy(2.5)]
  if (chore === 0) {
    const swing = Math.sin(t * 5 + i) * 0.5
    const bx = hand[0] + Math.sin(0.5 + swing) * 6 * s
    line(ctx, s, '#8a5a2b', hand, [bx, y - s * 1.5])
    ctx.fillStyle = '#c9a24a'
    ctx.beginPath()
    ctx.moveTo(bx - s, y - s * 1.6)
    ctx.lineTo(bx + s, y - s * 1.6)
    ctx.lineTo(bx + s * 1.8, y)
    ctx.lineTo(bx - s * 1.8, y)
    ctx.fill()
    spawn({ x: bx, y: y - s * 0.5, vx: 0, vy: (-6 * s) / 3, age: 0, life: 0.6, size: Math.max(1, s * 0.6), colour: '#b9a98a' })
  } else {
    const px = sx(12)
    ctx.fillStyle = '#2b2731'
    ctx.fillRect(Math.round(px), Math.round(y - 3.5 * s), Math.round(6 * s), Math.round(3.5 * s))
    ctx.fillStyle = '#3d3846'
    ctx.fillRect(Math.round(px - s * 0.5), Math.round(y - 4 * s), Math.round(7 * s), Math.ceil(s * 0.8))
    ctx.globalAlpha = 0.85
    ctx.fillStyle = accent
    ctx.fillRect(Math.round(px + s * 0.5), Math.round(y - 3.4 * s), Math.round(5 * s), Math.ceil(s * 0.6))
    ctx.globalAlpha = 1
    const angle = t * 4 + i
    line(ctx, s, '#8a5a2b', hand, [px + 3 * s + Math.cos(angle) * 1.6 * s, y - 3.6 * s + Math.sin(angle) * 0.4 * s])
    spawn({ x: px + 2.5 * s, y: y - 4 * s, vx: 0, vy: (-10 * s) / 3, age: 0, life: 0.9, size: Math.max(1, s * 0.5), colour: accent })
  }
}

// Curly hair, waistcoat, big bare feet; hops on the beat and raises a mug. Neighbours face each other.
function halfling(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, i: number): void {
  const up = Math.abs(Math.sin((t * 2.4 + i * 0.5) * Math.PI))
  const p = pen(ctx, x, y - up * s * 1.4, s, i % 2 ? -1 : 1)
  const HAIR = '#5b3a1e'
  const CURL = '#82592f'
  const VEST = '#3f6b35'
  const PANTS = '#7a5a3a'
  const FOOT = '#c4633f'
  p(2, 5, PANTS, 3)
  p(6, 5, PANTS, 3)
  p(1, 6, FOOT, 4)
  p(6, 6, FOOT, 4)
  p(2, 3, VEST, 2, 2)
  p(7, 3, VEST, 2, 2)
  p(4, 3, '#efe4c6', 3, 2)
  p(5, 3, '#d8b04a')
  p(0, 2, CLAY, 10)
  spans(p, HEAD, 0, CLAY)
  p(3, 1, EYE)
  p(7, 1, EYE)
  p(2, -1, HAIR, 7)
  p(2, 0, HAIR)
  p(8, 0, HAIR)
  p(2, -2, HAIR, 2)
  p(5, -2, HAIR, 2)
  p(8, -2, HAIR)
  p(3, -2, CURL)
  p(6, -2, CURL)
  const raise = up > 0.6 ? 2 : 0
  p(10, 1 - raise, CLAY, 1, 2)
  p(10, -2 - raise, '#d99a2b', 2, 3)
  p(10, -3 - raise, '#fffaf0', 2)
  p(12, -1 - raise, '#b07a1f')
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, i: number, accent: string): void {
  ctx.globalAlpha = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 4 - i * 0.9))
  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.arc(x + 2 * s, y - 3.5 * s, 1.6 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
}

function backdrop(ctx: CanvasRenderingContext2D, kind: CrewKind, w: number, s: number, t: number, ground: number): void {
  if (kind === 'trooper') {
    // The floor scrolls under the squad.
    ctx.fillStyle = 'rgba(160,180,210,.28)'
    const gap = 6 * s
    for (let x = -((t * 13 * s) % gap); x < w; x += gap) {
      ctx.fillRect(Math.round(x), ground + 1, Math.round(3 * s), Math.max(1, Math.round(s * 0.4)))
    }
  } else if (kind === 'halfling') {
    // Bunting across the top.
    const colours = ['#d8b04a', '#c0503a', '#3f6b35', '#2f5fae']
    const step = 3.5 * s
    const dip = 1.2 * s
    ctx.strokeStyle = 'rgba(230,220,190,.35)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, 1)
    ctx.quadraticCurveTo(w / 2, 1 + dip * 2, w, 1)
    ctx.stroke()
    for (let k = 0, x = step / 2; x < w; k++, x += step) {
      const sag = 1 + dip * (1 - ((x - w / 2) / (w / 2)) ** 2)
      ctx.fillStyle = colours[k % colours.length]!
      ctx.beginPath()
      ctx.moveTo(x - s * 0.9, sag)
      ctx.lineTo(x + s * 0.9, sag)
      ctx.lineTo(x, sag + 1.6 * s)
      ctx.fill()
    }
  }
}

/** Ages and moves the bits by dt seconds, dropping spent ones. */
export function stepBits(bits: Bit[], dt: number): Bit[] {
  return bits
    .map((b) => ({ ...b, age: b.age + dt, x: b.x + b.vx * dt, y: b.y + b.vy * dt }))
    .filter((b) => b.age < b.life)
}

/** Draws one frame of `count` figures at time t; `spawn` receives new dust, bubbles and confetti. */
export function drawCrew(
  ctx: CanvasRenderingContext2D,
  kind: CrewKind,
  count: number,
  accent: string,
  w: number,
  h: number,
  t: number,
  bits: Bit[],
  spawn: (bit: Bit) => void,
): void {
  const s = crewScale(kind, count, w, h)
  const ground = kind === 'dots' ? Math.round(h / 2 + 3.5 * s) : h - Math.max(1, Math.round(s * 0.8))
  backdrop(ctx, kind, w, s, t, ground)
  crewPositions(kind, count, w, s).forEach((x, i) => {
    if (kind === 'trooper') trooper(ctx, x, ground, s, t, i, accent)
    else if (kind === 'elf') elf(ctx, x, ground, s, t, i, accent, spawn)
    else if (kind === 'halfling') halfling(ctx, x, ground, s, t, i)
    else dot(ctx, x, ground, s, t, i, accent)
  })
  for (const b of bits) {
    ctx.globalAlpha = 1 - b.age / b.life
    ctx.fillStyle = b.colour
    ctx.fillRect(b.x, b.y, b.size, b.size)
  }
  ctx.globalAlpha = 1
  if (kind === 'halfling') {
    spawn({ x: 0, y: 2 * s, vx: 0, vy: (14 * s) / 3, age: 0, life: 1.2, size: Math.max(1, s * 0.6), colour: '' })
  }
}

/** What the animation needs from the browser; tests pass a fake. */
export interface CrewWindow {
  requestAnimationFrame: (cb: (now: number) => void) => number
  cancelAnimationFrame: (id: number) => void
  matchMedia?: (query: string) => Pick<MediaQueryList, 'matches'> & Partial<MediaQueryList>
  devicePixelRatio?: number
}

export interface CrewOptions {
  kind: CrewKind
  count: number
  accent: string
  width: number
  height: number
}

const REDUCED = '(prefers-reduced-motion: reduce)'
/** Chance per frame that a figure kicks up a bit; keeps the dust and bubbles sparse. */
const SPAWN_CHANCE = 0.3

/** Runs the crew on the canvas, or draws one still frame under reduced motion. Returns the cleanup. */
export function attachCrew(
  canvas: HTMLCanvasElement,
  options: CrewOptions,
  win: CrewWindow,
  random: () => number = Math.random,
): () => void {
  const { width, height } = options
  const motion = win.matchMedia?.(REDUCED) ?? null
  let frame: number | null = null
  let bits: Bit[] = []

  const draw = (t: number, live: boolean) => {
    const dpr = Math.min(2, win.devicePixelRatio || 1)
    const pw = Math.round(width * dpr)
    const ph = Math.round(height * dpr)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const born: Bit[] = []
    drawCrew(ctx, options.kind, options.count, options.accent, width, height, t, bits, (bit) => {
      if (!live || random() >= SPAWN_CHANCE) return
      // Confetti comes in with no place or colour of its own: it falls from anywhere along the top.
      born.push(bit.colour ? bit : { ...bit, x: random() * width, colour: `hsl(${Math.floor(random() * 360)},80%,62%)` })
    })
    bits = [...bits, ...born]
  }

  const stop = () => {
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
  }

  const start = () => {
    stop()
    bits = []
    if (motion?.matches) return draw(STILL_TIME, false)
    let began: number | null = null
    let last: number | null = null
    const tick = (now: number) => {
      began ??= now
      const dt = Math.min(0.05, last === null ? 0.016 : (now - last) / 1000)
      last = now
      bits = stepBits(bits, dt)
      draw((now - began) / 1000, true)
      frame = win.requestAnimationFrame(tick)
    }
    frame = win.requestAnimationFrame(tick)
  }

  start()
  motion?.addEventListener?.('change', start)
  return () => {
    stop()
    motion?.removeEventListener?.('change', start)
  }
}
