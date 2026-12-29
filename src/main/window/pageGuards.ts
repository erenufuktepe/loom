/** Reloads (and dev-server reloads) stay allowed; anything else would leave the app. */
export function isSamePage(target: string, current: string): boolean {
  const a = URL.parse(target)
  const b = URL.parse(current)
  if (!a || !b || a.protocol !== b.protocol) return false
  // The host too: file://server/… is a page on another computer.
  return a.protocol === 'file:' ? a.host === b.host && a.pathname === b.pathname : a.origin === b.origin
}

/** What the page may use of the browser's permissions (camera, location, notifications…): only copying text. */
export function allowsPermission(permission: string): boolean {
  return permission === 'clipboard-sanitized-write'
}
