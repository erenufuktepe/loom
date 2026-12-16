import { useRef, type JSX, type KeyboardEvent } from 'react'
import {
  HOUSE_DARK,
  HOUSES,
  hexAlpha,
  houseAction,
  houseInk,
  houseKeyAction,
  type HouseId,
} from '../../../state/houses'

// "Choose your house": four cards as one radiogroup. Arrows move between them, Enter or Space (or a click) joins.
export function HousePicker({
  value,
  onChange,
}: {
  value: HouseId
  onChange: (house: HouseId) => void
}): JSX.Element {
  const cards = useRef(new Map<HouseId, HTMLDivElement>())

  const onKeyDown = (id: HouseId, event: KeyboardEvent<HTMLDivElement>) => {
    const action = houseKeyAction(id, event.key)
    if (!action) return
    event.preventDefault()
    if ('pick' in action) onChange(action.pick)
    else cards.current.get(action.focus)?.focus()
  }

  return (
    <div className="house-picker" role="radiogroup" aria-label="Choose your house">
      {HOUSES.map((house) => {
        const selected = house.id === value
        return (
          <div
            key={house.id}
            ref={(el) => {
              if (el) cards.current.set(house.id, el)
              else cards.current.delete(house.id)
            }}
            className={selected ? 'house-picker-card selected' : 'house-picker-card'}
            role="radio"
            aria-checked={selected}
            aria-label={house.label}
            aria-describedby={`house-traits-${house.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(house.id)}
            onKeyDown={(event) => onKeyDown(house.id, event)}
            style={
              selected
                ? {
                    background: hexAlpha(house.colour, 0.16),
                    borderColor: house.second,
                    boxShadow: `0 0 0 1px ${house.second}, 0 0 34px -12px ${house.colour}`,
                  }
                : undefined
            }
          >
            <span
              className="house-picker-crest"
              style={{
                background: house.colour,
                boxShadow: `0 0 0 3px ${house.second}, 0 0 30px -6px ${house.colour}`,
              }}
            >
              <svg viewBox="0 0 24 24" width={46} height={46} aria-hidden="true" style={{ stroke: house.second }}>
                <path d={house.crest} />
              </svg>
            </span>
            <h2 className="house-picker-name">{house.label}</h2>
            <span className="house-picker-traits" id={`house-traits-${house.id}`}>
              {house.traits}
            </span>
            <span className="house-picker-swatches" aria-hidden="true">
              <span style={{ background: house.colour }} />
              <span style={{ background: house.second }} />
              <span style={{ background: HOUSE_DARK[house.id], border: '1px solid var(--line)' }} />
            </span>
            <span
              className="house-picker-action"
              aria-hidden="true"
              style={{
                background: selected ? house.colour : 'transparent',
                color: selected ? houseInk(house.id) : 'var(--text-strong)',
                border: `1px solid ${house.second}`,
              }}
            >
              {houseAction(house, selected)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
