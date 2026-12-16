import { useTheme, type ThemeId } from '../../state/theme'
import { HyperEmblem } from './hyper/HyperIcons'
import { RealmEmblem } from './realm/RealmEmblem'
import { SpellEmblem } from './spell/SpellEmblem'

/** The brand mark beside "Loom": the theme's emblem, or the plain letter in Dark Modern. */
export function ThemeEmblem({ theme: forced }: { theme?: ThemeId }) {
  const picked = useTheme((s) => s.theme)
  const theme = forced ?? picked
  switch (theme) {
    case 'hyper':
      return <HyperEmblem size={24} />
    case 'spell':
      return <SpellEmblem size={24} />
    case 'realm':
      return <RealmEmblem size={24} />
    case 'modern':
      return (
        <span className="app-mark" aria-hidden>
          L
        </span>
      )
  }
}
