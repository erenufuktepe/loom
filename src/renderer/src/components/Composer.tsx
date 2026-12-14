import { useState, type KeyboardEvent } from 'react'

interface Props {
  /** Rejecting puts the text back and shows the error. */
  onSend(text: string): Promise<void>
  placeholder: string
  autoFocus?: boolean
}

/** The message box under a conversation: Enter sends, Shift+Enter adds a line. */
export function Composer({ onSend, placeholder, autoFocus = false }: Props) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const message = text.trim()
    if (!message) return
    setText('')
    setError(null)
    try {
      await onSend(message)
    } catch (failure) {
      setText(message)
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div className="composer-wrap">
      {error && <p className="composer-error error-text">{error}</p>}
      <div className="composer">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          rows={3}
          autoFocus={autoFocus}
        />
        <button className="primary" onClick={() => void submit()} disabled={!text.trim()}>
          Send
        </button>
      </div>
    </div>
  )
}
