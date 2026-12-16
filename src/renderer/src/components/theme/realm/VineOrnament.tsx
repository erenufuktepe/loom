import type { JSX } from 'react'

const LEAVES = 'M26 11c-3-3-2-6 1-6 1 3 1 5-1 6zM62 17c3-2 6-1 6 2-3 1-5 0-6-2zM100 8c2-3 5-3 6 0-3 2-5 1-6 0zM142 12c3 0 5 2 4 5-3 0-4-2-4-5z'

/** A gold vine flourish for the foot of the sidebar. */
export function VineOrnament({ width = 180 }: { width?: number }): JSX.Element {
  return (
    <svg
      className="vine-ornament"
      viewBox="0 0 160 26"
      width={width}
      height={Math.round((width * 26) / 160)}
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      <path d="M4 18C26 6 46 24 80 13S134 4 156 16" fill="none" stroke="var(--accent)" strokeWidth="1.2" strokeLinecap="round" />
      <path
        d="M80 13c-3-7 5-10 7-5M40 14c2-6 9-6 9-1M120 9c-1 6 6 8 8 3"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1"
        strokeLinecap="round"
      />
      <path d={LEAVES} fill="var(--accent)" />
    </svg>
  )
}
