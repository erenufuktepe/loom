import type { ReactNode } from 'react'
import { useTheme, type ThemeId } from '../../state/theme'
import { LightBladeDuel } from './hyper/LightBladeDuel'
import { PartyWizard } from './realm/PartyWizard'
import { WizardDuel } from './spell/WizardDuel'

interface Props {
  width: number
  height: number
  /** What Dark Modern shows: the place's own mark, or nothing. */
  fallback?: ReactNode
  /** The picked theme when left out. */
  theme?: ThemeId
}

/** The theme's "Claude is working" animation. */
export function WorkingIndicator({ width, height, fallback = null, theme: forced }: Props) {
  const picked = useTheme((s) => s.theme)
  const theme = forced ?? picked
  switch (theme) {
    case 'hyper':
      return <LightBladeDuel width={width} height={height} />
    case 'spell':
      return <WizardDuel width={width} height={height} />
    case 'realm':
      return <PartyWizard width={width} height={height} />
    case 'modern':
      return <>{fallback}</>
  }
}
