import { formatDuration } from '../state/jobLabel'
import { useNow } from '../state/useNow'

/** Time since `since`, ticking every second by itself, so only this text renders again. */
export function Elapsed({ since }: { since: number }) {
  return <>{formatDuration(useNow(true) - since)}</>
}
