import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MoreIcon } from './Icons'

/** A button with a menu of actions. The browser opens, places and closes it, and gives the focus back. */
export function Menu(props: {
  /** The button's name, when what it shows doesn't say it. */
  label?: string
  title?: string
  className?: string
  button: ReactNode
  /** `MenuItem`s, under `MenuHeading`s if they need them; drawn only while the menu is open. */
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={props.className}
        popoverTarget={id}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={props.label}
        title={props.title}
      >
        {props.button}
      </button>
      <div
        id={id}
        popover="auto"
        role="menu"
        aria-label={props.label ?? props.title}
        className="menu"
        onToggle={(event) => setOpen(event.newState === 'open')}
        onKeyDown={moveFocus}
      >
        {open && <MenuItems>{props.children}</MenuItems>}
      </div>
    </>
  )
}

/** Takes the focus to the first item as the menu opens. */
function MenuItems({ children }: { children: ReactNode }) {
  return (
    <div className="menu-items" ref={(list) => list?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()}>
      {children}
    </div>
  )
}

/** `confirm`: what the item says after a first click, before a second one does it. */
export function MenuItem(props: {
  onPick: () => void
  title?: string
  disabled?: boolean
  confirm?: string
  children: ReactNode
}) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={armed ? 'danger' : undefined}
      title={props.title}
      disabled={props.disabled}
      onBlur={() => setArmed(false)}
      onClick={(event) => {
        if (props.confirm && !armed) return setArmed(true)
        event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
        props.onPick()
      }}
    >
      {armed ? props.confirm : props.children}
    </button>
  )
}

/** A row's less used actions, behind a … button. */
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu className="icon-button more-button" label={label} title={label} button={<MoreIcon />}>
      {children}
    </Menu>
  )
}

export function MenuHeading({ children }: { children: ReactNode }) {
  return (
    <div className="menu-heading" role="presentation">
      {children}
    </div>
  )
}

function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Tab') return event.currentTarget.hidePopover()
  const next = {
    ArrowDown: (at + 1) % items.length,
    ArrowUp: (at - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  items[next]?.focus()
}
