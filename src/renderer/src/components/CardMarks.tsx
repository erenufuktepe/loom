import type { ReactNode } from 'react'
import type { JiraCard } from '@shared/models'
import { priorityMark, typeMark } from '../state/board'

/** A small line drawing that says what `label` says; each shape reads without its colour. */
function Mark({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <svg
      className={`mark${className ? ` ${className}` : ''}`}
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {label && <title>{label}</title>}
      {children}
    </svg>
  )
}

const TYPES: Record<ReturnType<typeof typeMark>, ReactNode> = {
  bug: (
    <>
      <path d="M5.5 5.5a2.5 2.5 0 0 1 5 0M4.7 5.5h6.6v4.2a3.3 3.3 0 0 1-6.6 0z" />
      <path d="M8 7.5V13M4.7 8.5H2M4.7 6 2.6 4.4M4.9 11l-2.2 1.7M11.3 8.5H14M11.3 6l2.1-1.6M11.1 11l2.2 1.7" />
    </>
  ),
  story: <path d="M4 2.5h8v11L8 10.4 4 13.5z" />,
  epic: <path d="M9 1.8 3.5 9H8l-1 5.2L12.5 7H8z" />,
  subtask: <path d="M2.5 2.5h6v6h-6zM5.5 8.5v5h8v-6h-5" />,
  task: <path d="M2.5 2.5h11v11h-11zM5.2 8.2l2 2 3.6-4" />,
}

export function TypeMark({ type }: { type: string | null }) {
  const mark = typeMark(type)
  return (
    <Mark label={type ?? 'Card'} className={`type-${mark}`}>
      {TYPES[mark]}
    </Mark>
  )
}

const PRIORITIES: Record<NonNullable<ReturnType<typeof priorityMark>>, ReactNode> = {
  highest: <path d="M4 8l4-4 4 4M4 12.5l4-4 4 4" />,
  high: <path d="M4 10l4-4 4 4" />,
  medium: <path d="M4 6.2h8M4 9.8h8" />,
  low: <path d="M4 6l4 4 4-4" />,
}

/** Nothing without a priority; one with a name of the team's own shows as its name. */
export function PriorityMark({ priority }: { priority: string | null }) {
  if (!priority) return null
  const mark = priorityMark(priority)
  if (!mark) return <span className="mark-text">{priority}</span>
  return (
    <Mark label={`${priority} priority`} className={`priority-${mark}`}>
      {PRIORITIES[mark]}
    </Mark>
  )
}

/** An empty, a half and a full circle: how far along the work is. */
export function StageMark({ stage }: { stage: JiraCard['stage'] }) {
  return (
    <Mark className={`stage-${stage}`}>
      <circle cx="8" cy="8" r="5.4" />
      {stage === 'in-progress' && <path d="M8 4.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" stroke="none" />}
      {stage === 'done' && <path d="M5.6 8.2l1.7 1.7 3.2-3.6" />}
    </Mark>
  )
}
