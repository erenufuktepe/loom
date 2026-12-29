import type { ReactNode } from 'react'
import { fileName } from '../state/editors'

interface Props {
  path: string
  dirty: boolean
  /** What's special about the file, such as `New file`. */
  note?: ReactNode
  /** Buttons before the name. */
  lead?: ReactNode
  /** Saves it; the button shows while there are unsaved edits. */
  onSave?: () => void
  children?: ReactNode
}

/** The bar above the open file: its name and folder, whether it's saved, and what can be done with it. */
export function FileHead({ path, dirty, note, lead, onSave, children }: Props) {
  const { name, folder } = fileName(path)
  return (
    <header className="file-head">
      {lead}
      <div className="file-head-name" title={path}>
        <span>{name}</span>
        {folder && <span className="file-head-folder">{folder}</span>}
      </div>
      {note && <span className="file-head-note">{note}</span>}
      <div className="file-head-actions">
        {onSave && dirty && (
          <button className="primary small" onClick={onSave} title="Save your edits (Ctrl+S)">
            Save
          </button>
        )}
        {children}
      </div>
    </header>
  )
}
