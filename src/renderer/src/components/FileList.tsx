import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { FileChange, FileList as Listing } from '@shared/models'
import { STATUS_WORD } from '../state/changes'
import { STATUS_LETTER } from '../state/compare'
import { fileName } from '../state/editors'
import { fileTree, findFiles, foldersOf, treeRows, type TreeRow } from '../state/fileTree'
import { moveSelection } from '../state/palette'
import { FileIcon } from './FileIcon'
import { ChevronIcon, SearchIcon } from './Icons'

interface Props {
  listing: Listing
  changes: FileChange[] | undefined
  selected: string | null
  /** Set when the filter should take the focus as the list shows. */
  wantsFocusRef: RefObject<boolean>
  onOpen: (path: string) => void
}

/** The folder's files: a tree to look around in, or the best matches for what's typed. The filter has every key. */
export function FileList({ listing, changes, selected, wantsFocusRef, onOpen }: Props) {
  const id = useId()
  const filter = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(selected ? foldersOf(selected) : []))
  /** The row the keys act on, by path; the first one until an arrow moves it. */
  const [active, setActive] = useState<string | null>(selected)
  const searched = useDeferredValue(query.trim())
  const tree = useMemo(() => fileTree(listing.files), [listing.files])
  const found = useMemo(() => (searched ? findFiles(listing.files, searched) : null), [listing.files, searched])
  const status = useMemo(() => new Map(changes?.map((file) => [file.path, file.status])), [changes])
  const rows: TreeRow[] = useMemo(
    () => (found ? found.shown.map((path) => ({ kind: 'file' as const, path, depth: 0 })) : treeRows(tree, open)),
    [found, tree, open],
  )
  const at = Math.max(0, rows.findIndex((row) => row.kind !== 'more' && row.path === active))

  useEffect(() => {
    if (wantsFocusRef.current) filter.current?.focus()
    wantsFocusRef.current = false
  }, [wantsFocusRef])

  useEffect(() => {
    if (active) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [id, active, at])

  const toggle = (path: string, unfold = !open.has(path)) => {
    const next = new Set(open)
    if (unfold) next.add(path)
    else next.delete(path)
    setOpen(next)
  }
  const act = (row: TreeRow | undefined) => {
    if (!row || row.kind === 'more') return
    setActive(row.path)
    if (row.kind === 'folder') toggle(row.path)
    else onOpen(row.path)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const row = rows[at]
    const moves = event.key === 'ArrowDown' || event.key === 'ArrowUp'
    const next = moves ? moveSelection(event.key, active === null ? -1 : at, rows.length) : null
    if (next !== null) setActive(rows[active === null && event.key === 'ArrowUp' ? rows.length - 1 : next]!.path)
    else if (event.key === 'Enter') act(row)
    else if (event.key === 'Escape' && query) setQuery('')
    else if (!query && row?.kind === 'folder' && active && event.key === (row.open ? 'ArrowLeft' : 'ArrowRight')) {
      toggle(row.path)
    } else return
    event.preventDefault()
  }

  const more = found?.more ?? 0
  return (
    <div className="work-files">
      <div className="work-filter">
        <SearchIcon size={14} />
        <input
          ref={filter}
          placeholder={`Find in ${listing.files.length.toLocaleString()} files`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(null)
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-label="Find a file"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={rows.length > 0 ? `${id}-${at}` : undefined}
        />
      </div>
      <div className="work-list" id={`${id}-list`} role={found ? 'listbox' : 'tree'} aria-label="Files">
        {rows.map((row, index) => {
          const shared = {
            id: `${id}-${index}`,
            // Nothing is marked until an arrow or a word says where Enter goes.
            className: `work-row${row.path === selected && row.kind === 'file' ? ' on' : ''}${
              index === at && (active !== null || found) ? ' active' : ''
            }${row.kind === 'file' && status.has(row.path) ? ` status-${status.get(row.path)}` : ''}`,
            style: { paddingLeft: 10 + row.depth * 14 },
            // Keeps the focus in the filter, where the keys work.
            onMouseDown: (event: { preventDefault(): void }) => event.preventDefault(),
            onClick: () => act(row),
          }
          if (row.kind === 'more') {
            return (
              <div key={`more:${row.path}`} className="work-row more" style={shared.style} role="none">
                {row.count.toLocaleString()} more in this folder: type to find them
              </div>
            )
          }
          if (row.kind === 'folder') {
            return (
              <div key={`folder:${row.path}`} {...shared} role="treeitem" aria-level={row.depth + 1} aria-expanded={row.open}>
                <ChevronIcon open={row.open} size={16} />
                <span className="work-row-name">
                  <span className="work-row-file">{row.label}</span>
                </span>
              </div>
            )
          }
          return <FileRow key={row.path} row={row} {...shared} found={found !== null} change={status.get(row.path)} on={row.path === selected} />
        })}
        {found && rows.length === 0 && <p className="work-list-note">No file has “{searched}” in its path.</p>}
        {!found && rows.length === 0 && <p className="work-list-note">This folder is empty.</p>}
        {more > 0 && <p className="work-list-note">{more.toLocaleString()} more: type more to narrow it down.</p>}
        {listing.truncated && <p className="work-list-note">Only the first {listing.files.length.toLocaleString()} files are listed.</p>}
      </div>
    </div>
  )
}

interface FileRowProps {
  row: { path: string; depth: number }
  found: boolean
  on: boolean
  change: FileChange['status'] | undefined
  id: string
  className: string
  style: { paddingLeft: number }
  onMouseDown: (event: { preventDefault(): void }) => void
  onClick: () => void
}

function FileRow({ row, found, on, change, ...rest }: FileRowProps) {
  const { name, folder } = fileName(row.path)
  const role = found ? { role: 'option' } : { role: 'treeitem', 'aria-level': row.depth + 1 }
  return (
    <div {...rest} {...role} aria-selected={on} title={row.path}>
      <FileIcon path={row.path} />
      <span className="work-row-name">
        <span className="work-row-file">{name}</span>
        {found && folder && (
          <span className="work-row-folder">
            <span className="head">{folder}</span>
          </span>
        )}
      </span>
      {change && (
        <span className="file-status" title={STATUS_WORD[change]} aria-label={STATUS_WORD[change]} role="img">
          {STATUS_LETTER[change]}
        </span>
      )}
    </div>
  )
}
