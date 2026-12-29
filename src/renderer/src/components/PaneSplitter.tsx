import type { KeyboardEvent, PointerEvent } from 'react'
import { clampShare, DEFAULT_SHARE, MAX_SHARE, MIN_SHARE, shareAfterKey } from '../state/split'

/** The line between the conversation and the Work pane: drag it, move it with the arrows, or double-click to reset. */
export function PaneSplitter({ share, onChange }: { share: number; onChange: (share: number) => void }) {
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const line = event.currentTarget
    const pane = line.parentElement
    const area = pane?.parentElement?.getBoundingClientRect()
    if (!pane || !area || event.button !== 0) return
    event.preventDefault()
    line.focus({ preventScroll: true })
    line.setPointerCapture(event.pointerId)
    let latest = share
    // Only the pane's width follows the pointer; React hears about it once, at the end.
    const onMove = (move: globalThis.PointerEvent) => {
      latest = clampShare(((area.right - move.clientX) / area.width) * 100, area.width)
      pane.style.setProperty('--share', `${latest}%`)
    }
    const onEnd = () => {
      line.removeEventListener('pointermove', onMove)
      if (latest !== share) onChange(latest)
    }
    line.addEventListener('pointermove', onMove)
    line.addEventListener('lostpointercapture', onEnd, { once: true })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const width = event.currentTarget.parentElement?.parentElement?.clientWidth
    if (!width || event.ctrlKey || event.metaKey || event.altKey) return
    const next = shareAfterKey(event.key, share, width)
    if (next === null) return
    event.preventDefault()
    onChange(next)
  }

  return (
    <div
      className="pane-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the changes"
      aria-valuenow={Math.round(share)}
      aria-valuemin={MIN_SHARE}
      aria-valuemax={MAX_SHARE}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={drag}
      onDoubleClick={() => onChange(DEFAULT_SHARE)}
      onKeyDown={onKeyDown}
    />
  )
}
