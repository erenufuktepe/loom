import { useEffect, useState } from 'react'

/**
 * The time, refreshed every `intervalMs` while `active`, so timers stop when nothing runs.
 * Between ticks it is the last tick's time: a timer that just appeared can read 0s for up to one interval.
 */
export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [active, intervalMs])
  return now
}
