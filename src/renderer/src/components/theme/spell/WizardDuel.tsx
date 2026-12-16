import { useEffect, useRef, type JSX } from 'react'
import { DEFAULT_COLOURS, mountDuel, type DuelColours, type DuelEnv } from './duelGeometry'

const MOTION = '(prefers-reduced-motion: reduce)'

function readColours(): DuelColours {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    a: read('--duel-a', DEFAULT_COLOURS.a),
    b: read('--duel-b', DEFAULT_COLOURS.b),
    hat: read('--duel-hat', DEFAULT_COLOURS.hat),
  }
}

function browserEnv(): DuelEnv {
  const motion = typeof matchMedia === 'function' ? matchMedia(MOTION) : null
  return {
    requestFrame: (tick) => requestAnimationFrame(tick),
    cancelFrame: (id) => cancelAnimationFrame(id),
    now: () => performance.now(),
    pixelRatio: () => window.devicePixelRatio,
    reducedMotion: () => motion?.matches ?? false,
    onMotionChange: (cb) => {
      motion?.addEventListener('change', cb)
      return () => motion?.removeEventListener('change', cb)
    },
    readColours,
    onColoursChange: (cb) => {
      const observer = new MutationObserver(cb)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-house'] })
      return () => observer.disconnect()
    },
  }
}

// Claude at work in the Spellbook theme: two wizard Claudes locking spell beams.
export function WizardDuel({ width, height }: { width: number; height: number }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!canvas.current) return
    return mountDuel(canvas.current, width, height, browserEnv())
  }, [width, height])

  return (
    <canvas
      ref={canvas}
      className="wizard-duel"
      role="img"
      aria-label="Claude is working"
      style={{ display: 'block', width, height, flex: 'none' }}
    />
  )
}
