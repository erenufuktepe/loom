// Two pixel Claudes in pointed hats, wand beams locked in the middle. Geometry and sparks are pure; drawing takes any
// 2D context; `mountDuel` runs the loop with injected browser hooks so it can be tested without a DOM.

const TAU = Math.PI * 2
const CLAY = '#d97757'
const EYE = '#1b1410'
const WAND = '#5a3a24'
const FOE_HAT = '#2b2731'
const WHITE = '#ffffff'

// The mascot, 11 x 7 pixels: per row, pairs of first/last filled columns. The hat sits above it (rows -4 to -1).
const BODY = [[2, 8], [2, 2, 4, 6, 8, 8], [0, 10], [2, 8], [2, 8], [2, 2, 4, 4, 6, 6, 8, 8], [2, 2, 4, 4, 6, 6, 8, 8]]
const HAT = [[6, 6], [4, 6], [3, 7], [1, 9]]

export interface DuelColours {
  a: string
  b: string
  hat: string
}

export const DEFAULT_COLOURS: DuelColours = { a: '#ffcf5a', b: '#b56bff', hat: '#7c1d1b' }

export interface Point {
  x: number
  y: number
}

export interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  age: number
  colour: string
}

export interface DuelLayout {
  s: number
  ground: number
  m: number
  left: Point
  right: Point
  leftTip: Point
  rightTip: Point
  meet: Point
}

// Pixel size: the mascot is 13 rows tall with its hat and the pair spans ~34 columns.
export function duelScale(w: number, h: number): number {
  return Math.max(1, Math.floor(Math.min(h / 13, w / 34)))
}

// Where the beams meet, 0 (at the left wizard) to 1 (at the right one): drifts as each side gains ground.
export function meetingPoint(t: number): number {
  return 0.5 + 0.22 * Math.sin(t * 1.3) + 0.06 * Math.sin(t * 4.1)
}

// The wand tip of a wizard whose feet are at (x, y), facing right when dir is 1.
export function wandTip(x: number, y: number, s: number, dir: 1 | -1): Point {
  const hx = x + (dir > 0 ? 10.6 : 0.4) * s
  return { x: hx + dir * 3 * s, y: y - 4.4 * s - 2.2 * s }
}

export function duelLayout(w: number, h: number, t: number): DuelLayout {
  const s = duelScale(w, h)
  const ground = h - Math.max(1, Math.round(s * 0.8))
  const m = meetingPoint(t)
  // Whoever is being pushed leans back.
  const margin = Math.round(w * 0.03)
  const lean = (m - 0.5) * s * 2.4
  const bob = (k: number) => Math.round(Math.sin(t * 5 + k) * s * 0.4)
  const left = { x: margin + Math.min(0, lean * 0.5), y: ground + bob(0) }
  const right = { x: w - margin - 11 * s + Math.max(0, lean * 0.5), y: ground + bob(2) }
  const leftTip = wandTip(left.x, left.y, s, 1)
  const rightTip = wandTip(right.x, right.y, s, -1)
  const meet = { x: leftTip.x + (rightTip.x - leftTip.x) * m, y: (leftTip.y + rightTip.y) / 2 - s * 0.5 }
  return { s, ground, m, left, right, leftTip, rightTip, meet }
}

export function spawnSparks(at: Point, s: number, colours: DuelColours, random: () => number = Math.random): Spark[] {
  const palette = [colours.a, colours.b, WHITE]
  return [0, 1].map((k) => {
    const angle = random() * TAU
    const speed = ((20 + random() * 50) * s) / 3
    const life = 0.35 + random() * 0.3
    const colour = palette[k + (random() < 0.3 ? 1 : 0)] as string
    return { x: at.x, y: at.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 10, life, age: 0, colour }
  })
}

// Ages, moves and drops sparks; they fall a little as they fly.
export function stepSparks(sparks: Spark[], dt: number): Spark[] {
  const out: Spark[] = []
  for (const p of sparks) {
    const age = p.age + dt
    if (age >= p.life) continue
    out.push({ ...p, age, x: p.x + p.vx * dt, y: p.y + p.vy * dt, vy: p.vy + 60 * dt })
  }
  return out
}

type Ctx = CanvasRenderingContext2D

function wizard(ctx: Ctx, at: Point, s: number, dir: 1 | -1, hat: string, band: string, tip: Point): void {
  const px = (c: number, r: number, w = 1) => {
    const cx = dir > 0 ? c : 10 - c - (w - 1)
    ctx.fillRect(Math.round(at.x + cx * s), Math.round(at.y + (r - 7) * s), Math.ceil(w * s), Math.ceil(s))
  }
  const spans = (rows: number[][], top: number, colour: string) => {
    ctx.fillStyle = colour
    rows.forEach((row, i) => {
      for (let k = 0; k + 1 < row.length; k += 2) {
        const first = row[k] as number
        px(first, top + i, (row[k + 1] as number) - first + 1)
      }
    })
  }
  spans(BODY, 0, CLAY)
  ctx.fillStyle = EYE
  px(3, 1)
  px(7, 1)
  spans(HAT, -4, hat)
  ctx.fillStyle = band
  px(2, -1, 7)
  const hx = at.x + (dir > 0 ? 10.6 : 0.4) * s
  ctx.strokeStyle = WAND
  ctx.lineWidth = Math.max(1, s * 0.7)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(hx, at.y - 4.4 * s)
  ctx.lineTo(tip.x, tip.y)
  ctx.stroke()
}

function glow(ctx: Ctx, at: Point, r: number, colour: string, alpha: number): void {
  const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, r)
  g.addColorStop(0, colour)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalAlpha = alpha
  ctx.fillStyle = g
  ctx.fillRect(at.x - r, at.y - r, r * 2, r * 2)
  ctx.globalAlpha = 1
}

function beam(ctx: Ctx, from: Point, to: Point, colour: string, t: number, s: number, phase: number): void {
  const n = 12
  const pts: [number, number][] = []
  for (let k = 0; k <= n; k++) {
    const m = k / n
    const wobble = Math.sin(m * 10 - t * 24 + phase) * s * 0.45 * Math.sin(m * Math.PI)
    pts.push([from.x + (to.x - from.x) * m, from.y + (to.y - from.y) * m + wobble])
  }
  const line = (width: number, style: string, alpha: number, blur: number) => {
    ctx.globalAlpha = alpha
    ctx.strokeStyle = style
    ctx.lineWidth = width
    ctx.shadowColor = colour
    ctx.shadowBlur = blur
    ctx.beginPath()
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.stroke()
  }
  ctx.lineCap = 'round'
  line(s * 2.4, colour, 0.15, 0)
  line(s * 1.1, colour, 0.9, s * 2)
  line(Math.max(0.6, s * 0.35), WHITE, 0.9, 0)
  ctx.shadowBlur = 0
  ctx.globalAlpha = 1
}

// One frame at time t (seconds). Returns the sparks to carry into the next frame.
export function drawDuel(
  ctx: Ctx,
  w: number,
  h: number,
  t: number,
  dt: number,
  colours: DuelColours,
  sparks: Spark[],
  random: () => number = Math.random,
): Spark[] {
  const d = duelLayout(w, h, t)
  ctx.clearRect(0, 0, w, h)
  wizard(ctx, d.left, d.s, 1, colours.hat, colours.a, d.leftTip)
  wizard(ctx, d.right, d.s, -1, FOE_HAT, colours.b, d.rightTip)
  ctx.globalCompositeOperation = 'lighter'
  beam(ctx, d.leftTip, d.meet, colours.a, t, d.s, 0)
  beam(ctx, d.rightTip, d.meet, colours.b, t, d.s, 2)
  const pulse = 1 + 0.25 * Math.sin(t * 30)
  glow(ctx, d.meet, d.s * 5 * pulse, '#fff6d8', 0.55)
  glow(ctx, d.meet, d.s * 2.2 * pulse, WHITE, 0.95)
  const next = stepSparks(dt ? [...sparks, ...spawnSparks(d.meet, d.s, colours, random)] : sparks, dt)
  const size = Math.max(1, d.s * 0.5)
  for (const p of next) {
    ctx.globalAlpha = 1 - p.age / p.life
    ctx.fillStyle = p.colour
    ctx.fillRect(p.x, p.y, size, size)
  }
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  return next
}

// The time a reduced-motion still frame shows: beams locked a little off centre.
export const STILL_TIME = 0.8

export interface DuelEnv {
  requestFrame: (tick: (now: number) => void) => number
  cancelFrame: (id: number) => void
  now: () => number
  pixelRatio: () => number
  reducedMotion: () => boolean
  // Calls back when reduced motion is switched; returns the unsubscribe.
  onMotionChange: (cb: () => void) => () => void
  readColours: () => DuelColours
  // Calls back when the theme or house might have changed the colours; returns the unsubscribe.
  onColoursChange: (cb: () => void) => () => void
  random?: () => number
}

export interface DuelCanvas {
  width: number
  height: number
  getContext(kind: '2d'): Ctx | null
}

// Sizes the canvas for the pixel ratio and runs the duel until the returned stop is called.
export function mountDuel(canvas: DuelCanvas, w: number, h: number, env: DuelEnv): () => void {
  let frame: number | null = null
  let sparks: Spark[] = []
  let colours = env.readColours()
  let last: number | null = null
  let began = 0

  const draw = (t: number, dt: number) => {
    const ratio = Math.min(2, env.pixelRatio() || 1)
    const pw = Math.round(w * ratio)
    const ph = Math.round(h * ratio)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    sparks = drawDuel(ctx, w, h, t, dt, colours, sparks, env.random)
  }

  const tick = (now: number) => {
    const dt = Math.min(0.05, last === null ? 0.016 : (now - last) / 1000)
    last = now
    draw((now - began) / 1000, dt)
    frame = env.requestFrame(tick)
  }

  const stopLoop = () => {
    if (frame !== null) env.cancelFrame(frame)
    frame = null
  }

  const start = () => {
    stopLoop()
    sparks = []
    last = null
    if (env.reducedMotion()) return draw(STILL_TIME, 0)
    began = env.now()
    frame = env.requestFrame(tick)
  }

  const offMotion = env.onMotionChange(start)
  const offColours = env.onColoursChange(() => {
    colours = env.readColours()
    if (frame === null) draw(STILL_TIME, 0)
  })
  start()

  return () => {
    stopLoop()
    offMotion()
    offColours()
  }
}
