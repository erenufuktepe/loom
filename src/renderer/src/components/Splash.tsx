import type { ReactNode } from 'react'
import { ThemeEmblem } from './theme/ThemeEmblem'

interface Props {
  title: string
  note?: ReactNode
  steps?: ReactNode
  /** What the program that failed said, as it said it. */
  detail?: string
  busy?: boolean
  alert?: boolean
  /** The way on. */
  children?: ReactNode
}

/** The whole window when the app itself can't show: logging in, starting, or after a crash. */
export function Splash({ title, note, steps, detail, busy, alert, children }: Props) {
  return (
    <main className="splash" role={alert ? 'alert' : undefined} aria-busy={busy}>
      <div className="splash-body">
        <ThemeEmblem />
        <h1>{title}</h1>
        {note && <p role={busy ? 'status' : undefined}>{note}</p>}
        {steps}
        {detail && <pre className="splash-detail">{detail}</pre>}
        {children && <div className="row">{children}</div>}
      </div>
    </main>
  )
}
