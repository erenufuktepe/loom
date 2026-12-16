import { useEffect, useRef } from 'react'
import {
  COLS,
  crossing,
  EYE_ROW,
  GROUND,
  fighters,
  HERO,
  hexA,
  HILT,
  impactsBetween,
  LEG_ROW,
  LOCK,
  LOOP,
  PALETTE,
  pose,
  PX,
  RIVAL,
  ROWS,
  SCENE_W,
  TAU,
  type Fighter,
  type Point,
} from './duel'

type Particle =
  | { kind: 'spark'; x: number; y: number; vx: number; vy: number; life: number; age: number; colour: string }
  | { kind: 'ring'; x: number; y: number; vx: 0; vy: 0; life: number; age: number }

interface Scene {
  particles: Particle[]
  trails: [{ base: Point; tip: Point }[], { base: Point; tip: Point }[]]
  flash: number
  flashAt: Point
  shake: number
  lockAt: Point | null
  prevT: number
  colours: [string, string]
}


/** Two of Claude's pixel mascots crossing light blades, on a transparent canvas. Colours: `--blade-a`, `--blade-b`. */
export function LightBladeDuel({ width, height }: { width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cv = canvas.current
    if (!cv) return
    const css = getComputedStyle(cv)
    const scene: Scene = {
      particles: [],
      trails: [[], []],
      flash: 0,
      flashAt: { x: SCENE_W / 2, y: 40 },
      shake: 0,
      lockAt: null,
      prevT: 0,
      colours: [
        css.getPropertyValue('--blade-a').trim() || '#4aa8ff',
        css.getPropertyValue('--blade-b').trim() || '#ff3b3b',
      ],
    }
    const motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    let frame = 0
    let last: number | null = null

    const start = () => {
      cancelAnimationFrame(frame)
      if (motion?.matches) {
        // A single still: the blade lock, mid-crackle.
        const p = pose(4.9)
        const fs = fighters(p)
        scene.particles = []
        impact(scene, fs, 1.1)
        step(scene, 0.09)
        scene.flash = 0.5
        draw(cv, scene, fs, 4.9, width, height)
        return
      }
      const began = performance.now()
      const tick = (now: number) => {
        const dt = Math.min(0.05, last === null ? 0.016 : (now - last) / 1000)
        last = now
        const t = ((now - began) / 1000) % LOOP
        advance(cv, scene, t, dt, width, height)
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }
    start()
    motion?.addEventListener('change', start)
    return () => {
      cancelAnimationFrame(frame)
      motion?.removeEventListener('change', start)
    }
  }, [width, height])

  return (
    <canvas
      ref={canvas}
      className="light-duel"
      role="img"
      aria-label="Two Claudes duelling with light blades"
      style={{ display: 'block', width, height }}
    />
  )
}

function advance(cv: HTMLCanvasElement, scene: Scene, t: number, dt: number, width: number, height: number) {
  const fs = fighters(pose(t))
  for (const strength of impactsBetween(scene.prevT, t)) impact(scene, fs, strength)
  if (t > LOCK[0] && t < LOCK[1]) {
    const at = crossing(fs[0], fs[1])
    scene.lockAt = at
    sparks(scene, at, 3, 0.55)
    scene.flash = Math.max(scene.flash, 0.3 + Math.random() * 0.3)
    scene.flashAt = at
    scene.shake = Math.max(scene.shake, 0.6)
  }
  step(scene, dt)
  scene.prevT = t
  for (const i of [0, 1] as const) {
    scene.trails[i].unshift({ base: fs[i].base, tip: fs[i].tip })
    scene.trails[i].length = Math.min(scene.trails[i].length, 10)
  }
  draw(cv, scene, fs, t, width, height)
}

function impact(scene: Scene, fs: [Fighter, Fighter], strength: number) {
  // The break-apart bursts where the blades were locked, not where they are flying to.
  const at = strength > 1.5 && scene.lockAt ? scene.lockAt : crossing(fs[0], fs[1])
  sparks(scene, at, Math.round(34 * strength), strength)
  if (strength > 1.5) scene.particles.push({ kind: 'ring', x: at.x, y: at.y, vx: 0, vy: 0, life: 0.7, age: 0 })
  scene.flash = Math.min(1.4, scene.flash + strength)
  scene.flashAt = at
  scene.shake = Math.max(scene.shake, 2.6 * strength)
}

function sparks(scene: Scene, at: Point, count: number, strength: number) {
  const colours = ['#ffffff', '#fff3c0', '#ffd27a', ...scene.colours]
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.7
    const speed = (50 + Math.random() * 140) * strength
    scene.particles.push({
      kind: 'spark',
      x: at.x,
      y: at.y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      life: 0.25 + Math.random() * 0.5,
      age: 0,
      colour: colours[(Math.random() * colours.length) | 0]!,
    })
  }
}

function step(scene: Scene, dt: number) {
  for (const q of scene.particles) {
    q.age += dt
    if (q.kind === 'spark') {
      q.vy += 220 * dt
      q.vx *= 0.985
      if (q.y > GROUND && q.vy > 0) {
        q.y = GROUND
        q.vy *= -0.35
        q.vx *= 0.6
      }
      q.x += q.vx * dt
      q.y += q.vy * dt
    }
  }
  scene.particles = scene.particles.filter((q) => q.age < q.life).slice(-500)
  scene.flash *= Math.pow(0.0025, dt)
  scene.shake *= Math.pow(0.002, dt)
}

function draw(cv: HTMLCanvasElement, scene: Scene, fs: [Fighter, Fighter], t: number, width: number, height: number) {
  const dpr = Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1)
  const pw = Math.round(width * dpr)
  const ph = Math.round(height * dpr)
  if (cv.width !== pw || cv.height !== ph) {
    cv.width = pw
    cv.height = ph
  }
  const ctx = cv.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, pw, ph)
  const fw = 116
  const fh = 62
  const cx = SCENE_W / 2
  const cy = 58
  const zoom = Math.min(pw / fw, ph / fh) * (1 + 0.02 * Math.min(1, scene.flash))
  const sx = (Math.random() - 0.5) * scene.shake * 0.5
  const sy = (Math.random() - 0.5) * scene.shake * 0.5
  ctx.setTransform(zoom, 0, 0, zoom, pw / 2 - (cx + sx) * zoom, ph / 2 - (cy + sy) * zoom)
  fs.forEach((f) => body(ctx, f, fs, scene.colours, t))
  ctx.globalCompositeOperation = 'lighter'
  fs.forEach((f, i) => blade(ctx, scene, f, scene.colours[i]!, t, i, zoom))
  effects(ctx, scene)
  // Fade every edge, so glow and sparks never end on a hard line.
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  for (const [x1, y1] of [
    [pw, 0],
    [0, ph],
  ] as const) {
    const fade = ctx.createLinearGradient(0, 0, x1, y1)
    fade.addColorStop(0, 'rgba(0,0,0,0)')
    fade.addColorStop(0.14, '#000')
    fade.addColorStop(0.86, '#000')
    fade.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, pw, ph)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function effects(ctx: CanvasRenderingContext2D, scene: Scene) {
  for (const q of scene.particles) {
    const k = 1 - q.age / q.life
    if (q.kind === 'spark') {
      ctx.strokeStyle = q.colour
      ctx.globalAlpha = Math.min(1, k * 1.4)
      ctx.lineWidth = 0.7
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(q.x, q.y)
      ctx.lineTo(q.x - q.vx * 0.022, q.y - q.vy * 0.022)
      ctx.stroke()
    } else {
      ctx.strokeStyle = '#ffe9c0'
      ctx.globalAlpha = 0.3 * k * k
      ctx.lineWidth = 0.8 * k
      ctx.beginPath()
      ctx.ellipse(q.x, q.y, 8 + (1 - k) * 70, (8 + (1 - k) * 70) * 0.55, 0, 0, TAU)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  if (scene.flash > 0.02) {
    ctx.globalCompositeOperation = 'lighter'
    const f = Math.min(1.2, scene.flash) * 0.7
    const r = 12 + 20 * f
    const { x, y } = scene.flashAt
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(255,250,235,${0.55 * f})`)
    g.addColorStop(0.2, `rgba(255,225,170,${0.22 * f})`)
    g.addColorStop(1, 'rgba(255,200,140,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function body(ctx: CanvasRenderingContext2D, f: Fighter, fs: [Fighter, Fighter], colours: [string, string], t: number) {
  // Pixel by pixel in the body's own frame (mirrored for the fighter facing left), lit by both blades.
  const sprite = f.side > 0 ? HERO : RIVAL
  const blink = f.side > 0 && t % 3.1 < 0.12
  const stepUp = f.walk ? Math.floor(t * 14) % 2 : 0
  const x0 = (-COLS / 2) * PX
  const y0 = (-ROWS / 2) * PX
  const layers: Record<string, Path2D> = {}
  const all = new Path2D()
  sprite.forEach((row, r) => {
    for (let c = 0; c < COLS; c++) {
      let ch = row[c]!
      if (blink && r === EYE_ROW && ch === '.' && c > 2 && c < 9) ch = 'X'
      // Walking: every other leg lifts a pixel.
      if (r === LEG_ROW && ch !== '.' && (c === 2 || c === 6) === Boolean(stepUp)) ch = '.'
      if (ch === '.') continue
      ;(layers[ch] ??= new Path2D()).rect(x0 + c * PX, y0 + r * PX, PX + 0.04, PX + 0.04)
      all.rect(x0 + c * PX, y0 + r * PX, PX + 0.04, PX + 0.04)
    }
  })
  ctx.save()
  ctx.translate(f.c.x, f.c.y)
  ctx.rotate(f.rot)
  ctx.scale(f.side, 1)
  ctx.globalCompositeOperation = 'source-over'
  const px = Math.abs(ctx.getTransform().a)
  if (f.side < 0) {
    // A dim red aura outlines the dark robes against dark backgrounds.
    ctx.shadowColor = 'rgba(255,50,40,0.7)'
    ctx.shadowBlur = 1.6 * px
    ctx.fillStyle = PALETTE.k!
    ctx.fill(all)
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
  }
  for (const [ch, path] of Object.entries(layers)) {
    ctx.fillStyle = PALETTE[ch]!
    ctx.fill(path)
  }
  // Soft top light and a darker hem, so the flat pixels read as cloth and clay.
  const shade = ctx.createLinearGradient(0, y0, 0, -y0)
  shade.addColorStop(0, 'rgba(255,255,255,0.16)')
  shade.addColorStop(0.5, 'rgba(255,255,255,0)')
  shade.addColorStop(1, 'rgba(0,0,0,0.28)')
  ctx.save()
  ctx.clip(all)
  ctx.fillStyle = shade
  ctx.fillRect(x0, y0, COLS * PX, ROWS * PX)
  ctx.restore()
  if (layers.e) {
    ctx.shadowColor = '#ff2a1f'
    ctx.shadowBlur = 2.4 * px
    ctx.fillStyle = PALETTE.e!
    ctx.fill(layers.e)
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
  }
  ctx.restore()
  // Rim light from each blade, in the scene's own coordinates.
  ctx.save()
  ctx.translate(f.c.x, f.c.y)
  ctx.rotate(f.rot)
  ctx.scale(f.side, 1)
  ctx.clip(all)
  ctx.setTransform(
    ctx
      .getTransform()
      .scale(f.side, 1)
      .rotate((-f.rot * 180) / Math.PI)
      .translate(-f.c.x, -f.c.y),
  )
  ctx.globalCompositeOperation = 'lighter'
  fs.forEach((o, i) => {
    const mx = (o.base.x + o.tip.x) / 2
    const my = (o.base.y + o.tip.y) / 2
    const rim = ctx.createRadialGradient(mx, my, 0, mx, my, 32)
    rim.addColorStop(0, hexA(colours[i]!, 0.42))
    rim.addColorStop(1, hexA(colours[i]!, 0))
    ctx.fillStyle = rim
    ctx.fillRect(f.c.x - 20, f.c.y - 20, 40, 40)
  })
  ctx.restore()
  ctx.globalCompositeOperation = 'source-over'
}

function blade(ctx: CanvasRenderingContext2D, scene: Scene, f: Fighter, colour: string, t: number, i: number, zoom: number) {
  const trail = scene.trails[i as 0 | 1]
  if (trail.length > 1) {
    // Afterimages: thin fading copies of the blade along its recent path, only while it moves fast.
    ctx.lineCap = 'round'
    for (let k = 1; k < trail.length; k++) {
      const a = trail[k]!
      const b = trail[k - 1]!
      const sweep = Math.hypot(a.tip.x - b.tip.x, a.tip.y - b.tip.y)
      if (sweep < 1 || sweep > 30) continue
      const steps = Math.min(6, Math.ceil(sweep / 2))
      for (let j = 0; j < steps; j++) {
        const m = j / steps
        ctx.globalAlpha = (0.5 * (Math.min(0.16, sweep * 0.018) * (1 - (k - 1 + m) / trail.length))) / Math.sqrt(steps)
        ctx.strokeStyle = colour
        ctx.lineWidth = 3.6
        ctx.beginPath()
        ctx.moveTo(a.base.x + (b.base.x - a.base.x) * m, a.base.y + (b.base.y - a.base.y) * m)
        ctx.lineTo(a.tip.x + (b.tip.x - a.tip.x) * m, a.tip.y + (b.tip.y - a.tip.y) * m)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  }
  const hum = 1 + 0.07 * Math.sin(t * 95 + i * 2) + 0.04 * Math.random()
  const beams: [Point, Point][] = [[{ x: f.base.x + f.dir.x * 0.6, y: f.base.y + f.dir.y * 0.6 }, f.tip]]
  if (f.side < 0) {
    // Double-bladed staff: the hilt runs through the hand, a second blade out of its back end.
    const back = { x: f.pivot.x - f.dir.x * HILT, y: f.pivot.y - f.dir.y * HILT }
    beams.push([back, { x: back.x - f.dir.x * f.len * 0.85, y: back.y - f.dir.y * f.len * 0.85 }])
  }
  const line = (w: number, style: string, alpha: number, blur: number) => {
    ctx.globalAlpha = alpha
    ctx.strokeStyle = style
    ctx.lineWidth = w * hum
    ctx.lineCap = 'round'
    ctx.shadowColor = blur ? colour : 'transparent'
    ctx.shadowBlur = blur ? blur * zoom : 0
    for (const [a, b] of beams) {
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
  }
  line(15, colour, 0.08, 0)
  line(8, colour, 0.2, 0)
  line(4.2, colour, 0.95, 6)
  line(1.7, '#ffffff', 1, 2)
  ctx.shadowBlur = 0
  ctx.shadowColor = 'transparent'
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.lineCap = 'butt'
  ctx.strokeStyle = f.side < 0 ? '#2a2c31' : '#9ea4ad'
  ctx.lineWidth = 3.4
  const hiltFrom = f.side < 0 ? { x: f.pivot.x - f.dir.x * HILT, y: f.pivot.y - f.dir.y * HILT } : f.pivot
  ctx.beginPath()
  ctx.moveTo(hiltFrom.x, hiltFrom.y)
  ctx.lineTo(f.base.x, f.base.y)
  ctx.stroke()
  ctx.strokeStyle = '#3a3e46'
  ctx.lineWidth = 3.6
  for (const at of [0.3, 0.5, 0.7]) {
    const x = f.pivot.x + f.dir.x * HILT * at
    const y = f.pivot.y + f.dir.y * HILT * at
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + f.dir.x * 0.5, y + f.dir.y * 0.5)
    ctx.stroke()
  }
  ctx.strokeStyle = '#dfe2e7'
  ctx.lineWidth = 4.2
  ctx.beginPath()
  ctx.moveTo(f.base.x - f.dir.x * 0.9, f.base.y - f.dir.y * 0.9)
  ctx.lineTo(f.base.x, f.base.y)
  ctx.stroke()
  ctx.globalCompositeOperation = 'lighter'
}
