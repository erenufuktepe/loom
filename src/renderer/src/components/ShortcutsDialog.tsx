import { useOverlay } from '../state/overlay'
import { IS_MAC, keysText, SHORTCUT_GROUPS } from '../state/shortcuts'
import { CloseIcon } from './Icons'
import { Overlay } from './Overlay'

/** Every keyboard shortcut, opened from the command palette. */
export function ShortcutsDialog() {
  const close = useOverlay((s) => s.close)
  return (
    <Overlay label="Keyboard shortcuts" className="shortcuts">
      <header className="shortcuts-head">
        <h2>Keyboard shortcuts</h2>
        <button className="icon-button" onClick={close} title="Close" aria-label="Close">
          <CloseIcon />
        </button>
      </header>
      <div className="shortcuts-body">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.shortcuts.map(({ label, keys }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {keys.map((combo) => (
                      <kbd key={combo}>{keysText(combo, IS_MAC)}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Overlay>
  )
}
