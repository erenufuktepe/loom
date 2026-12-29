import { useOverlay } from '../state/overlay'
import { IS_MAC, keysText, SHORTCUT_GROUPS } from '../state/shortcuts'
import { Overlay } from './Overlay'

/** Every keyboard shortcut, opened from the command palette. */
export function ShortcutsDialog() {
  const close = useOverlay((s) => s.close)
  return (
    <Overlay label="Keyboard shortcuts" className="shortcuts">
      <div className="shortcuts-body">
        <h2>Keyboard shortcuts</h2>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title}>
            <h3 className="app-group-title">{group.title}</h3>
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
      <footer className="shortcuts-foot">
        <button className="primary" onClick={close}>
          Close
        </button>
      </footer>
    </Overlay>
  )
}
