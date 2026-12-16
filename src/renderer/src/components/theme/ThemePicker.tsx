import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { THEMES, useTheme, type ThemeId } from '../../state/theme'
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
    const away = (event: MouseEvent) => {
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
        <PaletteIcon />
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
              <span className="theme-check" aria-hidden>
                {option.id === theme ? '✓' : ''}
              </span>
              <span className="theme-name">{option.label}</span>
            </button>
          ))}
          {theme === 'spell' && (
            <button role="menuitem" className="theme-option" onClick={() => setOpen('house')}>
              <span className="theme-check" aria-hidden />
              <span className="theme-name">House…</span>
            </button>
          )}
        </div>
      )}
      {open === 'house' && (
        <div className="theme-house" role="dialog" aria-label="Pick a house" tabIndex={-1} ref={focusOnMount}>
          <h2>Choose your house</h2>
          <HousePicker value={house} onChange={setHouse} />
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      )}
    </div>
  )
}

function PaletteIcon() {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
      <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-1.2-1-1.6-1-2.6 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" />
      <circle cx="7.5" cy="11" r="1.2" />
      <circle cx="10" cy="7" r="1.2" />
      <circle cx="15" cy="7" r="1.2" />
    </svg>
  )
}

// Stable, so React calls it only when the dialog mounts.
const focusOnMount = (el: HTMLElement | null) => el?.focus()
