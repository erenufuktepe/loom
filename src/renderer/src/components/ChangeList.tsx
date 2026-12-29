import { memo, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import type { FileChange } from '@shared/models'
import { countWidths, folderLabels, movedFrom, STATUS_WORD } from '../state/changes'
import { STATUS_LETTER } from '../state/compare'
import { fileName } from '../state/editors'
import { isViewed, type Marks } from '../state/viewed'
import { FileIcon } from './FileIcon'
import { CheckIcon } from './Icons'

interface Props {
  files: FileChange[]
  selected: string | null
  marks: Marks
  onPick: (file: FileChange) => void
  onMark: (file: FileChange, viewed: boolean) => void
  onStep: (step: 1 | -1) => void
}

/** The changed files, each with its lines added and removed and a tick once you've looked at it. */
export const ChangeList = memo(function ChangeList({ files, selected, marks, onPick, onMark, onStep }: Props) {
  const folders = useMemo(() => folderLabels(files.map((file) => file.path)), [files])
  const widths = countWidths(files)
  const style = { '--added-w': `${widths.additions}ch`, '--removed-w': `${widths.deletions}ch` } as CSSProperties
  // Tab reaches the list once; the arrows move inside it.
  const entry = files.some((file) => file.path === selected) ? selected : files[0]?.path

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    onStep(event.key === 'ArrowDown' ? 1 : -1)
  }

  return (
    <ul className="work-list" aria-label="Changed files" style={style} onKeyDown={onKeyDown}>
      {files.map((file) => (
        <ChangeRow
          key={file.path}
          file={file}
          folder={folders.get(file.path)}
          on={file.path === selected}
          entry={file.path === entry}
          viewed={isViewed(marks, file)}
          onPick={onPick}
          onMark={onMark}
        />
      ))}
    </ul>
  )
})

interface RowProps extends Pick<Props, 'onPick' | 'onMark'> {
  file: FileChange
  folder: { head: string; tail: string } | undefined
  on: boolean
  entry: boolean
  viewed: boolean
}

const ChangeRow = memo(function ChangeRow({ file, folder, on, entry, viewed, onPick, onMark }: RowProps) {
  const button = useRef<HTMLButtonElement>(null)
  const { name } = fileName(file.path)
  const from = movedFrom(file)
  useEffect(() => {
    const row = button.current
    if (!on || !row) return
    row.scrollIntoView({ block: 'nearest' })
    if (row.closest('.work-list')?.contains(document.activeElement)) row.focus()
  }, [on])

  return (
    <li className={`work-row status-${file.status}${on ? ' on' : ''}${viewed ? ' viewed' : ''}`}>
      <button
        ref={button}
        className="work-row-main"
        onClick={() => onPick(file)}
        tabIndex={entry ? 0 : -1}
        aria-current={on || undefined}
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
      >
        <FileIcon path={file.path} />
        <span className="work-row-name">
          <span className="work-row-file">{name}</span>
          {folder?.tail && (
            <span className="work-row-folder">
              <span className="head">{folder.head}</span>
              <span className="tail">{folder.tail}</span>
            </span>
          )}
          {from && <span className="work-row-from">was {from}</span>}
        </span>
        <span className="work-counts">
          {file.binary ? (
            'binary'
          ) : (
            <>
              <span className="added">{file.additions > 0 && `+${file.additions}`}</span>
              <span className="removed">{file.deletions > 0 && `−${file.deletions}`}</span>
            </>
          )}
        </span>
        <span className="file-status" title={STATUS_WORD[file.status]} aria-label={STATUS_WORD[file.status]} role="img">
          {STATUS_LETTER[file.status]}
        </span>
      </button>
      <button
        className="work-tick"
        onClick={() => onMark(file, !viewed)}
        tabIndex={on ? 0 : -1}
        aria-pressed={viewed}
        aria-label={`Viewed ${name}`}
        title={viewed ? 'Viewed: click to clear' : 'Mark as viewed'}
      >
        <span className="tick-box">{viewed && <CheckIcon size={12} />}</span>
      </button>
    </li>
  )
})
