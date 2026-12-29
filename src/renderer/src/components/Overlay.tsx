import type { ReactNode } from 'react'
import { useOverlay } from '../state/overlay'

/** A modal dialog over the app: Escape or a click outside closes it, and focus goes back where it was. */
export function Overlay({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  const close = useOverlay((s) => s.close)
  return (
    <dialog
      ref={showModal}
      className={`overlay ${className}`}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      // The content fills the dialog, so only the backdrop hits the dialog itself.
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      {children}
    </dialog>
  )
}

/** Opening focuses the first field or button. Closing before the dialog leaves the page is what returns the focus. */
function showModal(dialog: HTMLDialogElement | null) {
  dialog?.showModal()
  return () => dialog?.close()
}
