import type { JSX } from 'react'

const LEAVES =
  'M20 29c-4 0-8-2-10-6 4 0 8 2 10 6zM20 29c4 0 8-2 10-6-4 0-8 2-10 6zM20 22c-3 0-7-2-8-5 3 0 7 2 8 5z' +
  'M20 22c3 0 7-2 8-5-3 0-7 2-8 5zM20 15c-2 0-5-2-6-4 2 0 5 2 6 4zM20 15c2 0 5-2 6-4-2 0-5 2-6 4zM20 9c-2-2-2-4 0-6 2 2 2 4 0 6z'

/** The realm theme's emblem: a leafy sprig inside a thin ring. */
export function RealmEmblem({ size = 34 }: { size?: number }): JSX.Element {
  return (
    <svg className="realm-emblem" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <circle cx="20" cy="20" r="18" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
      <path d="M20 35V6" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" />
      <path d={LEAVES} fill="var(--accent)" />
    </svg>
  )
}
