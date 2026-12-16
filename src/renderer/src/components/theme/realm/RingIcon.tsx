import { useId, type JSX } from 'react'
import { useReducedMotion } from './reducedMotion'

const BAND = 'M2 10a8 5.2 0 1 0 16 0a8 5.2 0 1 0-16 0zM3.6 9.4a6.4 3.75 0 1 0 12.8 0a6.4 3.75 0 1 0-12.8 0z'
const INNER_WALL = 'M3.6 9.4a6.4 3.75 0 0 1 12.8 0'
const FIRE = 'M2.8 9.7a7.2 4.45 0 1 0 14.4 0a7.2 4.45 0 1 0-14.4 0'
const GLINT = 'M14.6 5.4l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z'

/**
 * A slim gold band, tilted and hovering, with a fiery dashed glow running round it so it seems to turn: the realm
 * theme's working icon. `delay` (an SVG clock value such as '-0.8s') offsets the animations of one ring.
 */
export function RingIcon({ size = 18, delay = '0s' }: { size?: number; delay?: string }): JSX.Element {
  const still = useReducedMotion()
  // React's ids may hold characters a url(#…) reference trips on.
  const id = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const gold = `ring-gold-${id}`
  const inner = `ring-inner-${id}`
  return (
    <svg
      className="ring-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{ flex: 'none', overflow: 'visible' }}
    >
      <defs>
        <linearGradient id={gold} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff0b0" />
          <stop offset=".35" stopColor="#f2c445" />
          <stop offset=".7" stopColor="#b8801c" />
          <stop offset="1" stopColor="#6e4610" />
        </linearGradient>
        <linearGradient id={inner} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5a380a" />
          <stop offset="1" stopColor="#d9a431" />
        </linearGradient>
      </defs>
      <g transform={still ? 'rotate(-4 10 10)' : undefined}>
        {!still && (
          <animateTransform
            attributeName="transform"
            type="rotate"
            values="-7 10 10;7 10 10;-7 10 10"
            dur="5.2s"
            begin={delay}
            repeatCount="indefinite"
          />
        )}
        <g>
          {!still && (
            <animateTransform
              attributeName="transform"
              type="translate"
              values="0 0.6;0 -0.6;0 0.6"
              dur="2.6s"
              begin={delay}
              repeatCount="indefinite"
            />
          )}
          <ellipse cx="10" cy="15.6" rx="6" ry="1.1" fill="#000" opacity=".35" />
          <path d={BAND} fill={`url(#${gold})`} fillRule="evenodd" stroke="#6b430c" strokeWidth=".45" />
          <path d={INNER_WALL} fill="none" stroke={`url(#${inner})`} strokeWidth="1" />
          <path
            d={FIRE}
            fill="none"
            stroke="#ff8a2a"
            strokeWidth=".55"
            strokeLinecap="round"
            strokeDasharray="1.2 .6 .4 .6 2 .8"
            opacity={still ? 0.6 : 0.25}
            style={{ filter: 'drop-shadow(0 0 1px #ff6a10)' }}
          >
            {!still && (
              <>
                <animate attributeName="stroke-dashoffset" values="0;-33.6" dur="4s" begin={delay} repeatCount="indefinite" />
                <animate attributeName="opacity" values=".15;.95;.15" dur="3s" begin={delay} repeatCount="indefinite" />
              </>
            )}
          </path>
          <path d="M3.4 8.4a7 3.8 0 0 1 4-3.2" fill="none" stroke="#fffbe6" strokeWidth=".7" strokeLinecap="round" opacity=".85" />
          <path d={GLINT} fill="#fffbe6" opacity={still ? 0.8 : 0}>
            {!still && (
              <animate
                attributeName="opacity"
                values="0;1;0;0"
                keyTimes="0;0.12;0.3;1"
                dur="2.6s"
                begin={delay}
                repeatCount="indefinite"
              />
            )}
          </path>
        </g>
      </g>
    </svg>
  )
}
