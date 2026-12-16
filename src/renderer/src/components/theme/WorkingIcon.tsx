import { useTheme, type ThemeId } from '../../state/theme'
import { StatusDot } from '../StatusDot'
import { CrossedBlades } from './hyper/HyperIcons'
import { RingIcon } from './realm/RingIcon'
import { PotionIcon } from './spell/PotionIcon'

/** The theme's 18px mark beside a working job in the sidebar; `delay` keeps rows out of step. */
export function WorkingIcon({ title, delay = '0s', theme: forced }: { title?: string; delay?: string; theme?: ThemeId }) {
  const picked = useTheme((s) => s.theme)
  const theme = forced ?? picked
  switch (theme) {
    case 'hyper':
      return <CrossedBlades delay={delay} />
    case 'spell':
      return <PotionIcon delay={delay} />
    case 'realm':
      return <RingIcon delay={delay} />
    case 'modern':
      return <StatusDot status="running" title={title} />
  }
}

