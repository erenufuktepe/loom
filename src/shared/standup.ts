const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_MS = 24 * 60 * 60 * 1000

/** Local midnight of the last working day before `now`: Friday on Saturday, Sunday and Monday. */
export function standupSince(now: Date): Date {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const back = { 0: 2, 1: 3, 6: 1 }[day.getDay()] ?? 1
  day.setDate(day.getDate() - back)
  return day
}

/** "Since yesterday" when the window starts the day before, else "Since <weekday>". */
export function sinceLabel(since: Date, now: Date): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - since.getTime()) / DAY_MS)
  return days <= 1 ? 'Since yesterday' : `Since ${WEEKDAYS[since.getDay()]}`
}

/** The style a standup draft follows until the user writes their own. */
export const DEFAULT_STANDUP_STYLE = [
  '*Yesterday*',
  '• What got done, one line each: ticket key if any, PR number and what happened to it.',
  '*Today*',
  '• What comes next.',
  '*Roadblocks*',
  '• Only if there are any.',
].join('\n')
