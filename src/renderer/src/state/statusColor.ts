/** Distinct colours that read on the dark side bar, in the spirit of VS Code's palette. */
export const STATUS_COLORS = [
  '#9d9d9d',
  '#3794ff',
  '#b180d7',
  '#f48771',
  '#cca700',
  '#89d185',
  '#4ec9b0',
  '#c586c0',
  '#d7ba7d',
  '#9cdcfe',
  '#e2c08d',
] as const

/** Common statuses keep colours people expect: grey to do, blue in progress, red blocked, green done. */
const KNOWN: Record<string, string> = {
  'to do': '#9d9d9d',
  open: '#9d9d9d',
  backlog: '#9d9d9d',
  'in progress': '#3794ff',
  'in development': '#3794ff',
  'in review': '#b180d7',
  'code review': '#b180d7',
  'peer review': '#b180d7',
  blocked: '#f48771',
  'on hold': '#f48771',
  qa: '#cca700',
  testing: '#cca700',
  'in qa': '#cca700',
  done: '#89d185',
  closed: '#89d185',
  resolved: '#89d185',
  'selected for development': '#4ec9b0',
  'ready for development': '#4ec9b0',
}

/** The rest of the palette, for status names a team made up. */
const OTHERS = STATUS_COLORS.filter((color) => !Object.values(KNOWN).includes(color))

/** A Jira status's colour: the same status always looks the same everywhere. */
export function statusColor(status: string): string {
  const name = status.trim().toLowerCase()
  const known = KNOWN[name]
  if (known) return known
  // FNV-1a: small and stable across runs.
  let hash = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return OTHERS[hash % OTHERS.length]!
}
