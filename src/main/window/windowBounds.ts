import type { Rectangle } from 'electron'

/** How the window was left, kept in settings; its bounds are the ones it has when not maximized. */
export interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

export const WINDOW_KEY = 'window.state'
export const MIN_SIZE = { width: 900, height: 560 }
const DEFAULT_SIZE = { width: 1360, height: 880 }
/** How much of the window's top edge has to be on a display for it to be found and dragged. */
const VISIBLE = { width: 120, height: 40 }

/**
 * Where to open the window: as it was left, no bigger than its display. Without a usable position (first start, or
 * its display is gone) only a size comes back and the window opens centred.
 */
export function openingBounds(stored: unknown, workAreas: Rectangle[]): Partial<Rectangle> & { width: number; height: number } {
  const bounds = storedBounds(stored)
  if (!bounds) return DEFAULT_SIZE
  const area = workAreas.find((candidate) => titleBarShows(bounds, candidate))
  if (!area) return { width: bounds.width, height: bounds.height }
  const width = Math.max(MIN_SIZE.width, Math.min(bounds.width, area.width))
  const height = Math.max(MIN_SIZE.height, Math.min(bounds.height, area.height))
  return { x: bounds.x, y: bounds.y, width, height }
}

export function wasMaximized(stored: unknown): boolean {
  return (stored as Partial<WindowState> | null)?.maximized === true
}

function storedBounds(stored: unknown): Rectangle | null {
  const bounds = (stored as Partial<WindowState> | null)?.bounds
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isInteger)) return null
  return {
    ...bounds,
    width: Math.max(MIN_SIZE.width, bounds.width),
    height: Math.max(MIN_SIZE.height, bounds.height),
  }
}

function titleBarShows(bounds: Rectangle, area: Rectangle): boolean {
  const across = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
  // A few pixels above the top are normal: Windows counts the window's invisible border.
  return across >= VISIBLE.width && bounds.y >= area.y - 10 && bounds.y + VISIBLE.height <= area.y + area.height
}
