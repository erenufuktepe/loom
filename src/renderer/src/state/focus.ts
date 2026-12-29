/** Where the focus stays when a job tab opens: a dialog, the find bar, a menu, a code editor or another field. */
const KEEPS_FOCUS = 'dialog[open], .find-bar, [role="menu"], [role="dialog"], .cm-editor, input, textarea, select'

/** Whether the message box may take the focus from what has it now. */
export function mayTakeFocus(active: Pick<Element, 'closest'> | null): boolean {
  return !active?.closest(KEEPS_FOCUS)
}
