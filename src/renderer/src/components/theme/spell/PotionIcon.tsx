import type { JSX } from 'react'
import { useReducedMotion } from './reducedMotion'

const LIQUID = 'M5.4 12.5h9.2l1.5 2.8a2.2 2.2 0 0 1-1.9 3.2H5.8a2.2 2.2 0 0 1-1.9-3.2z'
const FLASK = 'M7.6 1.5h4.8M8.4 1.5v5.6L3.9 15.3a2.2 2.2 0 0 0 1.9 3.2h8.4a2.2 2.2 0 0 0 1.9-3.2L11.6 7.1V1.5'
const BUBBLE = '#fff6d8'

// Three bubbles: x, radius, how high they rise, period and phase (seconds) before the caller's delay.
const BUBBLES = [
  { cx: 9, r: 1, top: 3, dur: 1.2, phase: 0 },
  { cx: 11.2, r: 0.7, top: 5, dur: 1.2, phase: -0.5 },
  { cx: 10, r: 0.8, top: 1, dur: 1.6, phase: -0.9 },
]

// A bubbling flask: the Spellbook theme's working icon. `delay` shifts the animation so rows don't bubble in step.
export function PotionIcon({ size = 18, delay = '0s' }: { size?: number; delay?: string }): JSX.Element {
  const still = useReducedMotion()
  const offset = parseFloat(delay) || 0
  const begin = (phase: number) => `${+(offset + phase).toFixed(3)}s`
  return (
    <svg
      className="potion-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{ flex: 'none', overflow: 'visible' }}
    >
      <path d={LIQUID} fill="var(--potion, var(--running))">
        {!still && (
          <animate attributeName="opacity" values=".75;1;.75" dur="1.4s" begin={begin(0)} repeatCount="indefinite" />
        )}
      </path>
      <path
        d={FLASK}
        fill="none"
        stroke="var(--accent-line, var(--accent))"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      {BUBBLES.map((b) => (
        <circle key={b.cx} cx={b.cx} cy={still ? 15 - (15 - b.top) / 3 : 15} r={b.r} fill={BUBBLE}>
          {!still && (
            <>
              <animate
                attributeName="cy"
                values={`15;${b.top}`}
                dur={`${b.dur}s`}
                begin={begin(b.phase)}
                repeatCount="indefinite"
              />
              <animate
                attributeName="opacity"
                values="1;0"
                dur={`${b.dur}s`}
                begin={begin(b.phase)}
                repeatCount="indefinite"
              />
            </>
          )}
        </circle>
      ))}
    </svg>
  )
}
