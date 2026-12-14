/** What a key does in the message box: accept the suggestion, send, or nothing special. */
export function composerKey(
  event: { key: string; shiftKey: boolean; isComposing: boolean },
  suggesting: boolean,
): 'accept' | 'send' | null {
  // While an input method composes, Tab and Enter belong to it.
  if (event.shiftKey || event.isComposing) return null
  if (event.key === 'Tab' && suggesting) return 'accept'
  if (event.key === 'Enter') return 'send'
  return null
}
