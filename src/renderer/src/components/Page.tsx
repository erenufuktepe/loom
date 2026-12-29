import type { ReactNode } from 'react'

/** The top of a page: its name, one line about it, and its actions on the right. */
export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {note && <p className="page-note">{note}</p>}
      {children && <div className="page-actions">{children}</div>}
    </header>
  )
}

/** What a view shows with nothing in it: what will be here, and the way to get it. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  )
}
