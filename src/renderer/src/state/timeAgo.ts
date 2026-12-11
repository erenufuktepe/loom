const STEPS: [limitSeconds: number, unitSeconds: number, suffix: string][] = [
  [60, 1, 's'],
  [3600, 60, 'm'],
  [86_400, 3600, 'h'],
  [30 * 86_400, 86_400, 'd'],
  [365 * 86_400, 30 * 86_400, 'mo'],
  [Infinity, 365 * 86_400, 'y'],
]

/** Short age like "5m", "3h", "2d"; "now" under a minute. */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000)
  if (seconds < 60) return 'now'
  const [, unit, suffix] = STEPS.find(([limit]) => seconds < limit)!
  return `${Math.floor(seconds / unit)}${suffix}`
}
