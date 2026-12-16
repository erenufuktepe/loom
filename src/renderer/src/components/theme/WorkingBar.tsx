import { useTheme, type ThemeId } from '../../state/theme'

/** A glowing bar that sweeps while a job works, beside its timer on Home; Dark Modern has none. */
export function WorkingBar({ delay = '0s', theme: forced }: { delay?: string; theme?: ThemeId }) {
  const picked = useTheme((s) => s.theme)
  const theme = forced ?? picked
  if (theme === 'modern') return null
  return (
    <span className="working-bar" aria-hidden style={{ animationDelay: delay }}>
      <span style={{ animationDelay: delay }} />
    </span>
  )
}
