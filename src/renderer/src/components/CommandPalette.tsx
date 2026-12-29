import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { paletteItems, searchChatsItem } from '../state/commands'
import { useOverlay } from '../state/overlay'
import { groupResults, highlight, moveSelection, searchPalette, type PaletteItem, type PaletteResult } from '../state/palette'
import { IS_MAC, keysText, SHORTCUTS } from '../state/shortcuts'
import { useLoom } from '../state/store'
import { useTheme } from '../state/theme'
import {
  BoardIcon,
  ChatsIcon,
  ChevronIcon,
  CloseIcon,
  FilesIcon,
  HomeIcon,
  KeyboardIcon,
  LinkFolderIcon,
  PaletteIcon,
  PlusIcon,
  RefreshIcon,
  ReposIcon,
  SaveIcon,
  SearchIcon,
  SideBarIcon,
  StopIcon,
  WatchIcon,
} from './Icons'
import { Overlay } from './Overlay'
import { StatusDot } from './StatusDot'

/** By item id, or the part of it before the job or theme it's about. */
const ICONS: Record<string, (props: { size?: number }) => ReactNode> = {
  'page:new-chat': PlusIcon,
  'page:new-job': PlusIcon,
  'page:home': HomeIcon,
  'page:watch': WatchIcon,
  'page:board': BoardIcon,
  'page:repos': ReposIcon,
  'page:chats': ChatsIcon,
  'action:stop': StopIcon,
  'action:work-pane': FilesIcon,
  'action:find': SearchIcon,
  'action:search-chats': SearchIcon,
  'action:save-conversation': SaveIcon,
  'action:sidebar': SideBarIcon,
  'action:close-tab': CloseIcon,
  'action:refresh-prs': RefreshIcon,
  'action:refresh-jira': RefreshIcon,
  'action:add-project': PlusIcon,
  'action:link-root': LinkFolderIcon,
  'action:theme': PaletteIcon,
  'action:shortcuts': KeyboardIcon,
}
const NextIcon = (props: { size?: number }) => <ChevronIcon open={false} {...props} />

const LIST_ID = 'palette-list'
const optionId = (index: number) => `palette-option-${index}`

/** Ctrl/Cmd+P: jobs, pages, actions and repos in one searched list. */
export function CommandPalette() {
  // Read once: rows that moved while you type would make Enter pick another one.
  const [items] = useState(() => paletteItems(useLoom.getState(), useTheme.getState().theme, Date.now()))
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const found = useMemo(() => groupResults(searchPalette(items, query)), [items, query])
  // Nothing by name: the words may have been said in a chat.
  const results = found.length > 0 ? found : [{ item: searchChatsItem(query.trim()), labelHits: [], detailHits: [] }]
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!list.current) return
    // The first row brings its heading along.
    if (selected === 0) list.current.scrollTop = 0
    else document.getElementById(optionId(selected))?.scrollIntoView({ block: 'nearest' })
  }, [selected, found])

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
        aria-activedescendant={optionId(selected)}
        placeholder="Search jobs, pages, actions and repos"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setSelected(0)
        }}
        onKeyDown={onKeyDown}
      />
      {found.length === 0 && (
        <p className="palette-empty" role="status">
          No job, page, action or repo matches “{query.trim()}”.
        </p>
      )}
      {/* Pressing on a row keeps the focus in the search box. */}
      <div ref={list} id={LIST_ID} className="palette-list" role="listbox" aria-label="Results" onMouseDown={(event) => event.preventDefault()}>
        {found.length > 0 ? <Groups results={results} option={option} /> : results.map(option)}
      </div>
      <footer className="palette-foot" aria-hidden>
        <span>
          <kbd>Up</kbd> <kbd>Down</kbd> to move
        </span>
        <span>
          <kbd>Enter</kbd> to open
        </span>
        <span>
          <kbd>Esc</kbd> to close
        </span>
      </footer>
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
  onPoint: () => void
  onRun: () => void
}

function Option({ id, result, selected, onPoint, onRun }: OptionProps) {
  const { item, labelHits, detailHits } = result
  const Icon = ICONS[item.id.split(':').slice(0, 2).join(':')] ?? NextIcon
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
      <span className="palette-icon">
        {item.status ? <StatusDot status={item.status} /> : item.colour ? <span className="app-repo-swatch" aria-hidden /> : <Icon size={16} />}
      </span>
      <span className="palette-label">
        <Highlighted text={item.label} hits={labelHits} />
      </span>
      {item.detail && (
        <span className="palette-detail">
          <Highlighted text={item.detail} hits={detailHits} />
        </span>
      )}
      <span className="spacer" />
      {item.shortcut && <kbd>{keysText(SHORTCUTS[item.shortcut].keys[0]!, IS_MAC)}</kbd>}
    </div>
  )
}

function Highlighted({ text, hits }: { text: string; hits: number[] }) {
  if (hits.length === 0) return text
  return highlight(text, hits).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : part.text))
}
