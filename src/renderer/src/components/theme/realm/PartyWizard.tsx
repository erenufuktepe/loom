import { useCallback, type JSX } from 'react'
import { attachParty } from './partyDance'

/** Claude in a grey wizard hat dancing with a glowing staff: the realm theme's working animation. */
export function PartyWizard({ width, height }: { width: number; height: number }): JSX.Element {
  const attach = useCallback(
    (canvas: HTMLCanvasElement | null) => (canvas ? attachParty(canvas, width, height, window) : undefined),
    [width, height],
  )
  return (
    <canvas
      ref={attach}
      role="img"
      aria-label="Claude is working"
      className="party-wizard"
      style={{ display: 'block', width, height }}
    />
  )
}
