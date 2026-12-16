import { useCallback, type JSX } from 'react'
import { useTheme } from '../../state/theme'
import { attachCrew, crewLook } from './crew'

/** One figure per running subagent, in the picked theme's style. */
export function AgentCrew({ count, width, height }: { count: number; width: number; height: number }): JSX.Element {
  const theme = useTheme((s) => s.theme)
  const house = useTheme((s) => s.house)
  const { kind, accent } = crewLook(theme, house)
  const attach = useCallback(
    (canvas: HTMLCanvasElement | null) =>
      canvas ? attachCrew(canvas, { kind, count, accent, width, height }, window) : undefined,
    [kind, count, accent, width, height],
  )
  return (
    <canvas
      ref={attach}
      role="img"
      aria-label={count === 1 ? '1 subagent working' : `${count} subagents working`}
      className="agent-crew"
      style={{ display: 'block', width, height }}
    />
  )
}
