import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { paletteItems } from '../state/commands'
import { useOverlay } from '../state/overlay'
import { highlight, moveSelection, searchPalette, type PaletteItem, type PaletteResult } from '../state/palette'
import { IS_MAC, keysText, SHORTCUTS } from '../state/shortcuts'
import { useLoom } from '../state/store'
import { useTheme } from '../state/theme'
import { Overlay } from './Overlay'
import { StatusDot } from './StatusDot'

const LIST_ID = 'palette-list'
const optionId = (index: number) => `palette-option-${index}`

/** Ctrl/Cmd+P: jobs, pages, actions and repos in one searched list. */
export function CommandPalette() {
  // Read once: rows that moved while you type would make Enter pick another one.
  const [items] = useState(() => paletteItems(useLoom.getState(), useTheme.getState().theme, Date.now()))
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const results = useMemo(() => searchPalette(items, query), [items, query])
  const searching = query.trim() !== ''
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!list.current) return
    // The first row brings its heading along.
    if (selected === 0) list.current.scrollTop = 0
    else document.getElementById(optionId(selected))?.scrollIntoView({ block: 'nearest' })
  }, [selected, results])

  const run = (item: PaletteItem) => {
    // Closed first: the action may open the other overlay.
    useOverlay.getState().close()
    item.run()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      const result = results[selected]
      if (result && !event.repeat) run(result.item)
      return
    }
    // The search box is the one thing to focus here.
    if (event.key === 'Tab') event.preventDefault()
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const next = moveSelection(event.key, selected, results.length)
    if (next === null) return
    event.preventDefault()
    setSelected(next)
  }
  const option = (result: PaletteResult, index: number) => (
    <Option
      key={result.item.id}
      id={optionId(index)}
      result={result}
      selected={index === selected}
      showGroup={searching}
      onPoint={() => index !== selected && setSelected(index)}
      onRun={() => run(result.item)}
    />
  )

  return (
    <Overlay label="Command palette" className="palette">
      <input
        className="palette-input"
        role="combobox"
        aria-label="Search jobs, pages, actions and repos"
        aria-expanded
        aria-controls={LIST_ID}
        aria-autocomplete="list"
        aria-activedescendant={results.length > 0 ? optionId(selected) : undefined}
        placeholder="Search jobs, pages, actions and repos"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setSelected(0)
        }}
        onKeyDown={onKeyDown}
      />
      {/* Pressing on a row keeps the focus in the search box. */}
      <div ref={list} id={LIST_ID} className="palette-list" role="listbox" aria-label="Results" onMouseDown={(event) => event.preventDefault()}>
        {searching ? results.map(option) : <Groups results={results} option={option} />}
      </div>
      {results.length === 0 && (
        <p className="palette-empty" role="status">
          Nothing matches “{query.trim()}”.
        </p>
      )}
    </Overlay>
  )
}

function Groups({ results, option }: { results: PaletteResult[]; option: (result: PaletteResult, index: number) => ReactNode }) {
  const titles = [...new Set(results.map((result) => result.item.group))]
  return titles.map((title) => (
    <div key={title} role="group" aria-label={title}>
      <div className="app-group-title" aria-hidden>
        {title}
      </div>
      {results.map((result, index) => result.item.group === title && option(result, index))}
    </div>
  ))
}

interface OptionProps {
  id: string
  result: PaletteResult
  selected: boolean
  /** Search results mix the groups, so each row says its own. */
  showGroup: boolean
  onPoint: () => void
  onRun: () => void
}

function Option({ id, result, selected, showGroup, onPoint, onRun }: OptionProps) {
  const { item, labelHits, detailHits } = result
  return (
    <div
      id={id}
      className="palette-option"
      role="option"
      aria-selected={selected}
      style={item.colour ? ({ '--repo-colour': item.colour } as CSSProperties) : undefined}
      // Not mouseenter: rows scrolling under a resting pointer would take the selection.
      onMouseMove={onPoint}
      onClick={onRun}
    >
      {item.status && <StatusDot status={item.status} />}
      {!item.status && item.colour && <span className="app-repo-swatch" aria-hidden />}
      <span className="palette-label">
        <Highlighted text={item.label} hits={labelHits} />
      </span>
      {item.detail && (
        <span className="palette-detail">
          <Highlighted text={item.detail} hits={detailHits} />
        </span>
      )}
      <span className="spacer" />
      {showGroup && <span className="palette-group">{item.group}</span>}
      {item.shortcut && <kbd>{keysText(SHORTCUTS[item.shortcut].keys[0]!, IS_MAC)}</kbd>}
    </div>
  )
}

function Highlighted({ text, hits }: { text: string; hits: number[] }) {
  if (hits.length === 0) return text
  return highlight(text, hits).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : part.text))
}
