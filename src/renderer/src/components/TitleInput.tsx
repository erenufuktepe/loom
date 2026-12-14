import { useRef } from 'react'

/**
 * Edits a job's title in place: opens focused with the text selected. Enter, or leaving it changed, saves; Escape, or
 * leaving it unchanged, cancels. An empty title is never saved.
 */
export function TitleInput(props: { title: string; className?: string; onSave: (title: string) => void; onDone: () => void }) {
  // Enter or Escape unmounts the input, which blurs it: only the first ending counts.
  const ended = useRef(false)
  const end = (save: string | null) => {
    if (ended.current) return
    ended.current = true
    const title = save?.trim()
    if (title && title !== props.title) props.onSave(title)
    props.onDone()
  }
  return (
    <input
      className={`title-input${props.className ? ` ${props.className}` : ''}`}
      defaultValue={props.title}
      aria-label="Title"
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={(event) => end(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
          event.preventDefault()
          end(event.currentTarget.value)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          end(null)
        }
      }}
    />
  )
}
