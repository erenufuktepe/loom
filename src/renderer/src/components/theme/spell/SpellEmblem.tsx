import type { JSX } from 'react'

const COVER = 'M4 33c5-2 11-2 16 1 5-3 11-3 16-1V15c-5-2-11-2-16 1-5-3-11-3-16-1z'
const PAGES = 'M20 16v18M8 19c3-1 6-1 9 0M8 24c3-1 6-1 9 0M23 19c3-1 6-1 9 0M23 24c3-1 6-1 9 0'
const STAR = 'M20 1l1.5 3.5L25 6l-3.5 1.5L20 11l-1.5-3.5L15 6l3.5-1.5z'

// Spellbook's mark: an open book with a star above it.
export function SpellEmblem({ size = 34 }: { size?: number }): JSX.Element {
  const colour = 'var(--accent-line, var(--accent))'
  return (
    <svg className="spell-emblem" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <path d={COVER} fill="none" stroke={colour} strokeWidth={2.2} strokeLinejoin="round" />
      <path d={PAGES} stroke={colour} strokeWidth={1.4} strokeLinecap="round" />
      <path d={STAR} fill={colour} />
    </svg>
  )
}
