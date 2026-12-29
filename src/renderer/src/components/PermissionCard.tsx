import { useId, type KeyboardEvent } from 'react'
import type { PermissionDecision, PermissionRequest } from '@shared/models'
import { useLoom } from '../state/store'
import { approvalView } from '../state/toolView'
import { ToolDetails } from './ToolBody'

/**
 * Something Claude may only do with your yes: what will happen, then the answers. Up in an empty message box comes here.
 * The keys need Ctrl or Cmd and the card itself in focus, so typing never answers.
 */
export function PermissionCard({ request, root }: { request: PermissionRequest; root: string | null }) {
  const respond = useLoom((s) => s.respond)
  const view = approvalView(request, root)
  const id = useId()

  const answer = (card: Element | null, decision: PermissionDecision) => {
    // The card goes away with its focus.
    if (card?.contains(document.activeElement)) toMessageBox(card)
    void respond(request.id, decision)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const card = event.currentTarget
    if (event.key === 'Escape') {
      event.preventDefault()
      toMessageBox(card)
      return
    }
    if (event.target !== card || event.repeat || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
    if (event.key !== 'Enter' && event.key !== 'Backspace') return
    event.preventDefault()
    answer(card, event.key === 'Enter' ? 'allow' : 'deny')
  }

  const button = (label: string, decision: PermissionDecision, className?: string) => (
    <button className={className} onClick={(event) => answer(event.currentTarget.closest('.permission'), decision)}>
      {label}
    </button>
  )

  return (
    <section
      className="permission"
      role="alertdialog"
      aria-labelledby={`${id}-question`}
      aria-describedby={view.note ? `${id}-note` : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="permission-head">
        <strong id={`${id}-question`}>{view.question}</strong>
        {view.note && <span id={`${id}-note`}>{view.note}</span>}
      </div>
      <ToolDetails view={view} input={request.input} />
      <div className="permission-answers">
        {button('Allow', 'allow', 'primary')}
        {view.allowAll && button(view.allowAll, 'allow-session')}
        {button('Deny', 'deny')}
      </div>
    </section>
  )
}

function toMessageBox(from: Element): void {
  from.closest('.job-view')?.querySelector<HTMLElement>('.composer textarea')?.focus()
}
