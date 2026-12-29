/** The Work pane's share of the job workspace, in percent; the conversation has the rest. */
export const DEFAULT_SHARE = 52
export const MIN_SHARE = 25
export const MAX_SHARE = 78
/** Neither side gets narrower than this, whatever the share (`.work-pane` in workspace.css has the same limit). */
export const MIN_SIDE_PX = 320
const STEP = 2

/** The share clamped to what a workspace `width` px wide has room for. */
export function clampShare(share: number, width: number): number {
  const least = Math.max(MIN_SHARE, (MIN_SIDE_PX / width) * 100)
  const most = Math.min(MAX_SHARE, 100 - (MIN_SIDE_PX / width) * 100)
  return Math.round(Math.max(least, Math.min(most, share)) * 10) / 10
}

/** Where a key moves the split; null for any other key. The arrows move the line the way they point. */
export function shareAfterKey(key: string, share: number, width: number): number | null {
  switch (key) {
    case 'ArrowLeft':
      return clampShare(share + STEP, width)
    case 'ArrowRight':
      return clampShare(share - STEP, width)
    case 'Home':
      return clampShare(MAX_SHARE, width)
    case 'End':
      return clampShare(MIN_SHARE, width)
    case 'Enter':
      return DEFAULT_SHARE
    default:
      return null
  }
}

export function readShare(stored: string | null): number {
  const share = Number(stored)
  return share >= MIN_SHARE && share <= MAX_SHARE ? share : DEFAULT_SHARE
}
