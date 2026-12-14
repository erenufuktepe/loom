import { fileIcon } from '../state/fileIcons'

/** VS Code's default (Seti) file icon: a glyph of the bundled font, coloured per file type. */
export function FileIcon({ path }: { path: string }) {
  const { character, color } = fileIcon(path)
  return (
    <span className="file-icon" style={{ color }} aria-hidden>
      {character}
    </span>
  )
}
