import { useReducedMotion } from '../useReducedMotion'

/** The Hyperspace mark: a ringed diamond, cut by two bands of the panel colour. */
export function HyperEmblem({ size = 22 }: { size?: number }) {
  return (
    <svg className="hyper-emblem" viewBox="0 0 40 40" width={size} height={size} aria-hidden>
      <circle cx="20" cy="20" r="17" fill="none" style={{ stroke: 'var(--emblem)' }} strokeWidth="3" />
      <path d="M8 20 L20 10 L32 20 L20 30 Z" style={{ fill: 'var(--emblem)' }} />
      <path d="M3 15 H37 M3 25 H37" style={{ stroke: 'var(--panel)' }} strokeWidth="2.4" />
    </svg>
  )
}

/** Two light blades swinging into each other with a spark where they meet; `delay` keeps rows out of step. */
export function CrossedBlades({ size = 18, delay = '0s' }: { size?: number; delay?: string }) {
  const still = useReducedMotion()
  const swing = (values: string) =>
    still ? null : (
      <animateTransform
        attributeName="transform"
        type="rotate"
        values={values}
        keyTimes="0;0.3;0.5;1"
        dur="1.2s"
        begin={delay}
        repeatCount="indefinite"
      />
    )
  return (
    <svg className="crossed-blades" width={size} height={size} viewBox="0 0 20 20" aria-hidden style={{ flex: 'none', overflow: 'visible' }}>
      <g>
        <line
          x1="3"
          y1="18"
          x2="15"
          y2="4"
          strokeWidth="2"
          strokeLinecap="round"
          style={{ stroke: 'var(--blade-a)', filter: 'drop-shadow(0 0 2px var(--blade-a))' }}
        />
        {swing('-42 3 18;0 3 18;-4 3 18;-42 3 18')}
      </g>
      <g>
        <line
          x1="17"
          y1="18"
          x2="5"
          y2="4"
          strokeWidth="2"
          strokeLinecap="round"
          style={{ stroke: 'var(--blade-b)', filter: 'drop-shadow(0 0 2px var(--blade-b))' }}
        />
        {swing('42 17 18;0 17 18;4 17 18;42 17 18')}
      </g>
      <circle cx="10" cy="9.6" r="2.4" fill="#fff6d8" opacity={still ? 1 : 0}>
        {!still && (
          <animate
            attributeName="opacity"
            values="0;0;1;0;0"
            keyTimes="0;0.28;0.32;0.5;1"
            dur="1.2s"
            begin={delay}
            repeatCount="indefinite"
          />
        )}
      </circle>
    </svg>
  )
}
