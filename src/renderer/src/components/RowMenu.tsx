import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MoreIcon } from './Icons'

/** A row's less used actions, behind a … button. A native popover, so no scrolling list cuts it off. */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') menu.current?.hidePopover()
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    all[(at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }

  return (
    <>
      <button className="icon-button row-menu-button" popoverTarget={id} aria-haspopup="menu" aria-label={label} title={label}>
        <MoreIcon />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        className="row-menu"
        onKeyDown={onKeyDown}
        onToggle={(event) => event.newState === 'open' && items()[0]?.focus()}
        onClick={() => menu.current?.hidePopover()}
      >
        {children}
      </div>
    </>
  )
}

export function RowMenuItem(props: { label: string; title?: string; disabled?: boolean; confirm?: string; onPick: () => void }) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      role="menuitem"
      className={armed ? 'danger' : undefined}
      title={props.title}
      disabled={props.disabled}
      onBlur={() => setArmed(false)}
      onClick={(event) => {
        if (props.confirm && !armed) {
          // The menu stays open for the second click.
          event.stopPropagation()
          return setArmed(true)
        }
        setArmed(false)
        props.onPick()
      }}
    >
      {armed ? props.confirm : props.label}
    </button>
  )
}
