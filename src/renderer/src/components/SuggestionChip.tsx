/** Claude's suggested next message as a button: a click sends it as it is. */
export function SuggestionChip({ text, onSend }: { text: string; onSend: (text: string) => void }) {
  return (
    <button className="suggestion-chip" onClick={() => onSend(text)} title="Send this reply (Tab fills it in to edit first)">
      <span className="suggestion-mark" aria-hidden>
        ↳
      </span>
      <span className="suggestion-text">{text}</span>
      <span className="suggestion-send">Send</span>
    </button>
  )
}
