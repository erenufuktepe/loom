/** The light-blade duel's choreography: Claude's pixel mascot in two costumes, poses by time, blade geometry. */

export const TAU = Math.PI * 2
const DEG = Math.PI / 180
export const SCENE_W = 240
export const GROUND = 86
export const HILT = 7
export const BLADE = 26
export const LOOP = 7.2
export const LOCK: [number, number] = [4.4, 5.55]
const SPIN: [number, number] = [3.62, 3.98]

// Facing right. X = Claude, . = empty, other letters = PALETTE.
export const HERO = [
  '...hhhhh...',
  '..hXXXXXh..',
  '..hX.XX.X..',
  'aaXXXXXXXaa',
  '..rrrbrrr..',
  '..rrrrrrr..',
  '..r.r.r.r..',
  '..r.r.r.r..',
]
export const RIVAL = [
  '...ddddd...',
  '..dXXXXXd..',
  '..dXeXXeX..',
  'kkXXXXXXXkk',
  '..kkkkkkk..',
  '..kkkkkkk..',
  '..k.k.k.k..',
  '..k.k.k.k..',
]
export const PALETTE: Record<string, string> = {
  X: '#d97757',
  h: '#6b4a2f',
  a: '#cdb88f',
  r: '#8a5a36',
  b: '#3a2818',
  d: '#3d3844',
  k: '#2b2731',
  e: '#ffd23a',
}
export const PX = 2.3
export const COLS = 11
export const ROWS = 8
const ARM_ROW = 3
export const EYE_ROW = 2
export const LEG_ROW = 7

type Ease = 'io' | 'in' | 'out'
/** time, left angle, right angle (degrees, toward the other fighter), left/right step in, left/right hover, easing, impact. */
export type Key = [number, number, number, number, number, number, number, Ease, number?]

export const KEYS: Key[] = [
  [0.0, 10, 10, 0, 0, 0, 0, 'io'],
  [0.55, -55, 12, -3, 0, -1, 0, 'io'],
  [0.7, 38, 36, 9, 3, -3, 0, 'in', 1],
  [0.8, 37, 37, 9, 3, -3, 0, 'io'],
  [1.1, 20, 25, 2, 0, 0, 0, 'out'],
  [1.5, 15, -60, 0, -3, 0, -1, 'io'],
  [1.65, 96, 94, 3, 9, 0, 2, 'in', 1],
  [1.75, 97, 95, 3, 9, 0, 2, 'io'],
  [1.95, 60, 70, 2, 4, 0, 0, 'out'],
  [2.08, 36, 40, 6, 6, -1, -1, 'in', 0.8],
  [2.22, 92, 60, 3, 3, 0, 0, 'out'],
  [2.34, 98, 92, 6, 6, 1, 1, 'in', 0.8],
  [2.48, 50, 90, 3, 3, 0, 0, 'out'],
  [2.6, 40, 38, 7, 7, -1, -1, 'in', 0.9],
  [3.0, 10, 10, -10, -10, -9, -9, 'out'],
  [3.4, 15, 12, -7, -7, 0, 0, 'io'],
  [3.62, -25, 15, -5, -7, 1, 0, 'io'],
  [3.84, -70, 18, 3, -6, -13, 0, 'out'],
  [4.0, 38, 38, 10, 4, -4, 0, 'in', 1.2],
  [4.12, 38, 39, 10, 4, -4, 0, 'io'],
  [4.4, 36, 40, 7, 7, -1, -1, 'io'],
  [5.4, 34, 42, 10, 4, -1, -1, 'io'],
  [5.55, 39, 37, 4, 10, -1, -1, 'io'],
  [5.72, -20, -20, -11, -11, -5, -5, 'out', 1.8],
  [6.6, 10, 10, 0, 0, 0, 0, 'io'],
  [7.2, 10, 10, 0, 0, 0, 0, 'io'],
]

export const EASE: Record<Ease, (p: number) => number> = {
  io: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  in: (p) => p * p * p * p,
  out: (p) => 1 - Math.pow(1 - p, 3),
}

export interface Pose {
  aL: number
  aR: number
  dxL: number
  dxR: number
  dyL: number
  dyR: number
  leanL: number
  leanR: number
  rotL: number
  rotR: number
  walkL: boolean
  walkR: boolean
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** The pose `t` seconds into the loop (0 ≤ t < LOOP). */
export function pose(t: number): Pose {
  let k = 0
  while (k < KEYS.length - 2 && KEYS[k + 1]![0] <= t) k++
  const a = KEYS[k]!
  const b = KEYS[k + 1]!
  const ease = EASE[b[7]]
  const e = ease(clamp01((t - a[0]) / (b[0] - a[0])))
  const v = (i: number) => (a[i] as number) + ((b[i] as number) - (a[i] as number)) * e
  // Where a step was a moment ago: a fighter whose step changed since then is walking.
  const earlier = (i: number) =>
    (a[i] as number) + ((b[i] as number) - (a[i] as number)) * ease(clamp01((t - 0.03 - a[0]) / (b[0] - a[0])))
  const p = {
    aL: v(1),
    aR: v(2),
    dxL: v(3),
    dxR: v(4),
    dyL: v(5) + Math.sin(t * 2.1) * 1.1,
    dyR: v(6) + Math.sin(t * 2.3 + 1) * 1.1,
  }
  if (t > LOCK[0] && t < LOCK[1]) {
    p.aL += Math.sin(t * 41) * 2.2 + Math.sin(t * 17) * 1.4
    p.aR += Math.sin(t * 37 + 1) * 2.2 + Math.sin(t * 19) * 1.2
    p.dxL += Math.sin(t * 13) * 1.3
    p.dxR += Math.sin(t * 11 + 2) * 1.3
  }
  const spin = clamp01((t - SPIN[0]) / (SPIN[1] - SPIN[0]))
  const leanL = p.dxL * 0.014
  const leanR = -p.dxR * 0.014
  return {
    ...p,
    leanL,
    leanR,
    // The spin attack: one full turn of the body while the blade stays raised.
    rotL: leanL + TAU * EASE.io(spin),
    rotR: leanR,
    walkL: Math.abs(v(3) - earlier(3)) > 0.08,
    walkR: Math.abs(v(4) - earlier(4)) > 0.08,
  }
}

export interface Point {
  x: number
  y: number
}

export interface Fighter {
  side: 1 | -1
  c: Point
  rot: number
  walk: boolean
  pivot: Point
  base: Point
  tip: Point
  dir: Point
  len: number
}

/** Both fighters in scene units: left (the hero, side 1) and right (the rival, side -1), each with its blade. */
export function fighters(p: Pose, len = BLADE): [Fighter, Fighter] {
  const make = (side: 1 | -1, cx: number, cy: number, deg: number, rot: number, lean: number, walk: boolean): Fighter => {
    const a = deg * DEG + side * lean
    const dir = { x: side * Math.sin(a), y: -Math.cos(a) }
    // The blade is held at the end of the front arm, which turns with the body.
    const ox = side * (COLS / 2) * PX
    const oy = (ARM_ROW + 0.5 - ROWS / 2) * PX
    const pivot = { x: cx + ox * Math.cos(rot) - oy * Math.sin(rot), y: cy + ox * Math.sin(rot) + oy * Math.cos(rot) }
    const base = { x: pivot.x + dir.x * HILT, y: pivot.y + dir.y * HILT }
    const tip = { x: pivot.x + dir.x * (HILT + len), y: pivot.y + dir.y * (HILT + len) }
    return { side, c: { x: cx, y: cy }, rot, walk, pivot, base, tip, dir, len }
  }
  return [
    make(1, 86 + p.dxL, 72 + p.dyL, p.aL, p.rotL, p.leanL, p.walkL),
    make(-1, 154 - p.dxR, 72 + p.dyR, p.aR, p.rotR, p.leanR, p.walkR),
  ]
}

/** Where the two blades cross, else halfway between their tips. */
export function crossing(f1: Fighter, f2: Fighter): Point {
  const p = f1.base
  const r = { x: f1.tip.x - p.x, y: f1.tip.y - p.y }
  const q = f2.base
  const s = { x: f2.tip.x - q.x, y: f2.tip.y - q.y }
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) > 1e-6) {
    const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / den
    const u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / den
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { x: p.x + r.x * t, y: p.y + r.y * t }
  }
  return { x: (f1.tip.x + f2.tip.x) / 2, y: (f1.tip.y + f2.tip.y) / 2 }
}

/** Impacts whose time falls in (from, to], wrapping round the loop's end. */
export function impactsBetween(from: number, to: number): number[] {
  const passed = (k: number) => (from <= to ? k > from && k <= to : k > from || k <= to)
  return KEYS.filter((key) => key[8] && passed(key[0])).map((key) => key[8]!)
}

/** `#rgb` or `#rrggbb` with an alpha, as rgba(). Anything else comes back unchanged. */
export function hexA(hex: string, a: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const digits = m[1]!.length === 3 ? [...m[1]!].map((d) => d + d).join('') : m[1]!
  const n = parseInt(digits, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
