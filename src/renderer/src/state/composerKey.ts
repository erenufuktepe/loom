/** What a key does in the message box: accept the suggestion, send, go up to an approval, or nothing special. */
export function composerKey(
  event: { key: string; shiftKey: boolean; isComposing: boolean },
  suggesting: boolean,
  /** The box is empty and an approval waits above it. */
  answering = false,
): 'accept' | 'send' | 'answer' | null {
  // While an input method composes, Tab and Enter belong to it.
  if (event.shiftKey || event.isComposing) return null
  if (event.key === 'Tab' && suggesting) return 'accept'
  if (event.key === 'Enter') return 'send'
  if (event.key === 'ArrowUp' && answering) return 'answer'
  return null
}
