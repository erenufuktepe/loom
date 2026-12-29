export const IS_MAC = globalThis.navigator?.userAgent.includes('Macintosh') ?? false

export type ShortcutId =
  | 'palette'
  | 'new-chat'
  | 'needs-you'
  | 'home'
  | 'chats'
  | 'find'
  | 'next-tab'
  | 'previous-tab'
  | 'tab-number'
  | 'close-tab'
  | 'sidebar'

export interface ShortcutInfo {
  label: string
  /** `Mod` is Cmd on macOS and Ctrl elsewhere. */
  keys: string[]
}

/** The shortcuts that work everywhere; `shortcutOf` matches these keys. */
export const SHORTCUTS: Record<ShortcutId, ShortcutInfo> = {
  palette: { label: 'Command palette', keys: ['Mod+P', 'Mod+Shift+P'] },
  'new-chat': { label: 'New chat', keys: ['Mod+N'] },
  'needs-you': { label: 'Next job that needs you', keys: ['Mod+J'] },
  home: { label: 'Home', keys: ['Mod+Shift+H'] },
  chats: { label: 'Chats', keys: ['Mod+K'] },
  find: { label: 'Find in conversation', keys: ['Mod+F'] },
  'next-tab': { label: 'Next tab', keys: ['Ctrl+Tab'] },
  'previous-tab': { label: 'Previous tab', keys: ['Ctrl+Shift+Tab'] },
  'tab-number': { label: 'Tab 1 to 8, or 9 for the last one', keys: ['Mod+1…9'] },
  'close-tab': { label: 'Close tab', keys: ['Mod+W'] },
  sidebar: { label: 'Show or hide the sidebar', keys: ['Mod+B'] },
}

/** Every shortcut by where it works, for the Keyboard shortcuts dialog. The local ones live in their own views. */
export const SHORTCUT_GROUPS: { title: string; shortcuts: ShortcutInfo[] }[] = [
  { title: 'Anywhere', shortcuts: Object.values(SHORTCUTS) },
  {
    title: 'Writing a message',
    shortcuts: [
      { label: 'Send', keys: ['Enter'] },
      { label: 'New line', keys: ['Shift+Enter'] },
      { label: "Use Claude's suggestion", keys: ['Tab'] },
      { label: 'Start the job on the New job page', keys: ['Mod+Enter'] },
    ],
  },
  {
    title: 'Answering an approval',
    shortcuts: [
      { label: 'Go to it from an empty message box', keys: ['Up'] },
      { label: 'Allow, once there', keys: ['Mod+Enter'] },
      { label: 'Deny, once there', keys: ['Mod+Backspace'] },
      { label: 'Back to the message box', keys: ['Escape'] },
    ],
  },
  {
    title: 'Finding in a conversation',
    shortcuts: [
      { label: 'Next match', keys: ['Enter'] },
      { label: 'Previous match', keys: ['Shift+Enter'] },
      { label: 'Close', keys: ['Escape'] },
    ],
  },
  {
    title: 'Changes and files',
    shortcuts: [
      { label: 'Save', keys: ['Mod+S'] },
      { label: 'Next change', keys: ['Alt+F5'] },
      { label: 'Previous change', keys: ['Alt+Shift+F5'] },
      { label: 'Next file', keys: ['Alt+F6'] },
      { label: 'Previous file', keys: ['Alt+Shift+F6'] },
      { label: 'Mark a file viewed and open the next', keys: ['Alt+F7'] },
    ],
  },
]

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & {
  getModifierState?: KeyboardEvent['getModifierState']
}

export interface ShortcutHit {
  id: ShortcutId
  /** The digit pressed, for `tab-number`. */
  digit?: number
}

/**
 * The app shortcut a key press is, if any. Other modifiers than the ones listed rule it out: AltGr types characters and
 * counts as Ctrl+Alt on Windows, and Ctrl+letter edits text on macOS.
 */
export function shortcutOf(event: KeyEvent, mac: boolean): ShortcutHit | null {
  if (event.altKey || event.getModifierState?.('AltGraph')) return null
  const digit = digitOf(event)
  if (digit && !event.shiftKey && modifiersMatch(['Mod'], event, mac)) return { id: 'tab-number', digit }
  const key = keyOf(event)
  for (const [id, { keys }] of Object.entries(SHORTCUTS)) {
    for (const combo of keys) {
      const parts = combo.toLowerCase().split('+')
      if (parts.pop() !== key || parts.includes('shift') !== event.shiftKey) continue
      if (modifiersMatch(combo.split('+'), event, mac)) return { id: id as ShortcutId }
    }
  }
  return null
}

function modifiersMatch(parts: string[], event: KeyEvent, mac: boolean): boolean {
  const mod = parts.includes('Mod')
  return event.metaKey === (mod && mac) && event.ctrlKey === (parts.includes('Ctrl') || (mod && !mac))
}

/** The letter on the key; on a keyboard without Latin letters, the one in its place on a US keyboard. */
function keyOf(event: KeyEvent): string {
  const key = event.key.toLowerCase()
  if (key.length !== 1 || /[a-z]/.test(key)) return key
  return /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? key
}

/** By place first: some keyboards need Shift to type a digit. */
function digitOf(event: KeyEvent): number | null {
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? /^[1-9]$/.exec(event.key)?.[0]
  return digit ? Number(digit) : null
}

const MAC_SYMBOLS: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' }
const MAC_ORDER = ['Ctrl', 'Alt', 'Shift', 'Mod']

/** The keys as the system writes them: Ctrl+Shift+H, or ⇧⌘H on macOS. */
export function keysText(combo: string, mac: boolean): string {
  const parts = combo.split('+')
  if (!mac) return parts.map((part) => (part === 'Mod' ? 'Ctrl' : part)).join('+')
  const modifiers = MAC_ORDER.filter((name) => parts.includes(name)).map((name) => MAC_SYMBOLS[name])
  return modifiers.join('') + parts[parts.length - 1]
}
