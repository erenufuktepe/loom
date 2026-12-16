// The party wizard: Claude's pixel mascot in a grey hat, bobbing to a beat with a glowing staff and confetti.

const CLAY = '#d97757'
const EYE = '#1b1410'
const BEARD_COLOUR = '#e9e6df'
const HAT_COLOUR = '#8c929c'
const STAFF_COLOUR = '#6b4526'
// Column spans per row (start, end, start, end…): the mascot is 11 x 7, the hat sits on rows -4 to -1.
const BODY = [[2, 8], [2, 2, 4, 6, 8, 8], [0, 10], [2, 8], [2, 8], [2, 2, 4, 4, 6, 6, 8, 8], [2, 2, 4, 4, 6, 6, 8, 8]]
const HAT = [[6, 6], [4, 6], [3, 7], [1, 9]]
const BEARD = [[3, 7], [3, 7]]

export const BEATS_PER_SECOND = 2.2
export const STILL_TIME = 0.8

export interface Confetti {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  age: number
  hue: number
}

/** Size of one mascot pixel in CSS pixels. */
export function partyScale(width: number, height: number): number {
  return Math.max(1, Math.floor(Math.min(height / 14, width / 16)))
}

/** How high the wizard hops (CSS px) and how far it tilts (radians) at time t seconds. */
export function partyPose(t: number, s: number): { hop: number; tilt: number } {
  const phase = t * BEATS_PER_SECOND * Math.PI
  return { hop: Math.abs(Math.sin(phase)) * s * 1.6, tilt: Math.sin(phase) * 0.16 }
}

/** The hat band and halo hue at time t, 0 to 360. */
export function partyHue(t: number): number {
  return (t * 160) % 360
}

/** Half the frames drop a new piece of confetti somewhere along the top edge. */
export function spawnConfetti(width: number, random: () => number): Confetti | null {
  if (random() >= 0.5) return null
  return { x: random() * width, y: -2, vx: (random() - 0.5) * 10, vy: 18 + random() * 18, life: 1.6, age: 0, hue: random() * 360 }
}

/** Ages and moves every piece by dt seconds, dropping the ones that are spent or have fallen out of view. */
export function stepConfetti(pieces: Confetti[], dt: number, height: number): Confetti[] {
  return pieces
    .map((p) => ({ ...p, age: p.age + dt }))
    .filter((p) => p.age < p.life && p.y < height)
    .map((p) => ({ ...p, x: p.x + p.vx * dt, y: p.y + p.vy * dt }))
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, alpha: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, colour)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.globalAlpha = alpha
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
  ctx.globalAlpha = 1
}

// Feet at (x, y). Returns the tip of the staff.
function wizard(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, band: string): { x: number; y: number } {
  const px = (c: number, r: number, w = 1) =>
    ctx.fillRect(Math.round(x + c * s), Math.round(y + (r - 7) * s), Math.ceil(w * s), Math.ceil(s))
  const spans = (rows: number[][], top: number, colour: string) => {
    ctx.fillStyle = colour
    rows.forEach((row, i) => {
      for (let k = 0; k + 1 < row.length; k += 2) px(row[k]!, top + i, row[k + 1]! - row[k]! + 1)
    })
  }
  spans(BODY, 0, CLAY)
  ctx.fillStyle = EYE
  px(3, 1)
  px(7, 1)
  spans(BEARD, 3, BEARD_COLOUR)
  px(5, 5)
  spans(HAT, -4, HAT_COLOUR)
  ctx.fillStyle = band
  px(2, -1, 7)
  const sx = x + 10.5 * s
  ctx.fillStyle = STAFF_COLOUR
  ctx.fillRect(Math.round(sx - s * 0.3), Math.round(y - 10 * s), Math.ceil(s * 0.7), Math.round(10 * s))
  return { x: sx, y: y - 10.5 * s }
}

/** Draws one frame at time t; the confetti is drawn as given. */
export function drawParty(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, confetti: Confetti[]): void {
  const s = partyScale(w, h)
  const { hop, tilt } = partyPose(t, s)
  const hue = partyHue(t)
  const x = Math.round(w / 2 - 5.5 * s)
  const ground = h - Math.max(1, Math.round(s * 0.6))
  glow(ctx, w / 2, ground - 5 * s, s * 9, `hsla(${hue},90%,60%,1)`, 0.28)
  ctx.save()
  ctx.translate(w / 2, ground)
  ctx.rotate(tilt)
  ctx.translate(-w / 2, -ground - hop)
  const tip = wizard(ctx, x, ground, s, `hsl(${hue},85%,62%)`)
  ctx.globalCompositeOperation = 'lighter'
  glow(ctx, tip.x, tip.y, s * 3.4, `hsla(${(hue + 120) % 360},95%,65%,1)`, 0.9)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(tip.x - s * 0.5, tip.y - s * 0.5, s, s)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 0.85
  const bit = Math.max(1, s * 0.6)
  for (const p of confetti) {
    ctx.fillStyle = `hsl(${(p.hue + t * 200) % 360},85%,62%)`
    ctx.fillRect(p.x, p.y, bit, bit)
  }
  ctx.globalAlpha = 1
}

/** What the animation needs from the browser; tests pass a fake. */
export interface PartyWindow {
  requestAnimationFrame: (cb: (now: number) => void) => number
  cancelAnimationFrame: (id: number) => void
  matchMedia?: (query: string) => Pick<MediaQueryList, 'matches'> & Partial<MediaQueryList>
  devicePixelRatio?: number
}

const REDUCED = '(prefers-reduced-motion: reduce)'

/**
 * Sizes the canvas for the pixel ratio and runs the animation, or draws one still frame when reduced motion is
 * asked for. Returns the cleanup: it cancels the pending frame and stops listening for motion changes.
 */
export function attachParty(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  win: PartyWindow,
  random: () => number = Math.random,
): () => void {
  const motion = win.matchMedia?.(REDUCED) ?? null
  let frame: number | null = null
  let confetti: Confetti[] = []

  const draw = (t: number) => {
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
    drawParty(ctx, width, height, t, confetti)
  }

  const stop = () => {
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
  }

  const start = () => {
    stop()
    confetti = []
    if (motion?.matches) return draw(STILL_TIME)
    let began: number | null = null
    let last: number | null = null
    const tick = (now: number) => {
      began ??= now
      const dt = Math.min(0.05, last === null ? 0.016 : (now - last) / 1000)
      last = now
      const piece = spawnConfetti(width, random)
      confetti = stepConfetti(piece ? [...confetti, piece] : confetti, dt, height)
      draw((now - began) / 1000)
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
