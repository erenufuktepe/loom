import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { THEMES, useTheme, type ThemeId } from '../../state/theme'
import { CheckIcon, PaletteIcon } from '../Icons'
import { HousePicker } from './spell/HousePicker'

type Open = 'none' | 'menu' | 'house'

/** The sidebar footer's palette button: a menu of themes, and Spellbook's house choice. */
export function ThemePicker() {
  const theme = useTheme((s) => s.theme)
  const house = useTheme((s) => s.house)
  const setTheme = useTheme((s) => s.setTheme)
  const setHouse = useTheme((s) => s.setHouse)
  const [open, setOpen] = useState<Open>('none')
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (open === 'none') return
    const away = (event: globalThis.MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen('none')
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const close = () => {
    setOpen('none')
    button.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open !== 'none') {
      event.stopPropagation()
      close()
    }
    if (open === 'menu' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('.theme-option') ?? [])]
      const at = items.indexOf(document.activeElement as HTMLButtonElement)
      const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }
  }
  const pick = (id: ThemeId) => {
    setTheme(id)
    if (id === 'spell') setOpen('house')
    else close()
  }

  return (
    <div className="theme-picker" ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        className="icon-button theme-button"
        onClick={() => setOpen(open === 'none' ? 'menu' : 'none')}
        title="Theme"
        aria-label="Theme"
        aria-haspopup="menu"
        aria-expanded={open === 'menu'}
      >
        <PaletteIcon size={14} />
      </button>
      {open === 'menu' && (
        <div className="theme-menu" role="menu" aria-label="Theme">
          {THEMES.map((option) => (
            <button
              key={option.id}
              role="menuitemradio"
              aria-checked={option.id === theme}
              className={`theme-option${option.id === theme ? ' on' : ''}`}
              autoFocus={option.id === theme}
              onClick={() => pick(option.id)}
            >
              {/* The attributes bring the theme's own variables, so the preview can't go out of date. */}
              <span
                className="theme-preview"
                data-theme={option.id}
                data-house={option.id === 'spell' ? house : undefined}
                aria-hidden
              >
                <span className="theme-preview-name">Aa</span>
                <span className="theme-preview-accent" />
              </span>
              <span className="theme-name">{option.label}</span>
              <span className="theme-check">{option.id === theme && <CheckIcon size={14} />}</span>
            </button>
          ))}
          {theme === 'spell' && (
            <button role="menuitem" className="theme-option" onClick={() => setOpen('house')}>
              <span className="theme-name">Choose a house…</span>
            </button>
          )}
        </div>
      )}
      {open === 'house' && (
        <dialog
          ref={showModal}
          className="theme-house"
          aria-label="Choose your house"
          onCancel={(event) => {
            event.preventDefault()
            close()
          }}
          // The padding is the dialog's too, so a click counts as outside only past its edges.
          onMouseDown={(event) => event.target === event.currentTarget && outside(event) && close()}
        >
          <h2>Choose your house</h2>
          <HousePicker value={house} onChange={setHouse} />
          <button className="primary" onClick={close}>
            Done
          </button>
        </dialog>
      )}
    </div>
  )
}

function outside({ clientX: x, clientY: y, currentTarget }: MouseEvent<HTMLElement>): boolean {
  const box = currentTarget.getBoundingClientRect()
  return x < box.left || x > box.right || y < box.top || y > box.bottom
}

// Stable, so React calls it only when the dialog mounts. The picked house gets the focus.
const showModal = (dialog: HTMLDialogElement | null) => dialog?.showModal()
