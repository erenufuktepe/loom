import type { PointerEvent } from 'react'

const LIMITS = { left: { min: 170, max: 600, var: '--sidebar-w' }, right: { min: 220, max: 640, var: '--rightbar-w' } }

/** Restores the side bar widths dragged last time. */
for (const { var: name } of Object.values(LIMITS)) {
  const saved = localStorage.getItem(`loom${name}`)
  if (saved) document.documentElement.style.setProperty(name, saved)
}

/** The draggable edge between a side bar and the editor area. Widths live in CSS variables, so dragging never re-renders. */
export function Sash({ side }: { side: 'left' | 'right' }) {
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const sash = event.currentTarget
    const bar = side === 'left' ? sash.previousElementSibling : sash.nextElementSibling
    if (!(bar instanceof HTMLElement)) return
    const { min, max, var: name } = LIMITS[side]
    const startX = event.clientX
    const startWidth = bar.getBoundingClientRect().width
    sash.setPointerCapture(event.pointerId)
    sash.classList.add('dragging')
    const move = (moveEvent: globalThis.PointerEvent) => {
      const delta = side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX
      const width = `${Math.round(Math.min(max, Math.max(min, startWidth + delta)))}px`
      document.documentElement.style.setProperty(name, width)
    }
    const up = () => {
      sash.classList.remove('dragging')
      sash.removeEventListener('pointermove', move)
      sash.removeEventListener('pointerup', up)
      localStorage.setItem(`loom${name}`, document.documentElement.style.getPropertyValue(name))
    }
    sash.addEventListener('pointermove', move)
    sash.addEventListener('pointerup', up)
  }
  return <div className={`sash sash-${side}`} onPointerDown={onPointerDown} role="separator" aria-orientation="vertical" />
}
