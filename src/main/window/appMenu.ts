import type { MenuItemConstructorOptions } from 'electron'

/**
 * Loom's own menu, in place of Electron's default one, whose Ctrl/Cmd+W closes the window (and so quits on Windows):
 * those keys close tabs in the page. macOS takes copy, paste, hide and quit from here; elsewhere the bar stays hidden
 * until Alt is pressed.
 */
export function appMenuTemplate(options: { mac: boolean; packaged: boolean }): MenuItemConstructorOptions[] {
  const { mac, packaged } = options
  const development: MenuItemConstructorOptions[] = [
    { role: 'reload' },
    { role: 'forceReload' },
    { role: 'toggleDevTools' },
    { type: 'separator' },
  ]
  const view: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      ...(packaged ? [] : development),
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  }
  if (!mac) return [{ label: 'File', submenu: [{ role: 'quit' }] }, { role: 'editMenu' }, view]
  const window: MenuItemConstructorOptions = {
    role: 'window',
    submenu: [
      { role: 'minimize' },
      { role: 'zoom' },
      { role: 'close', accelerator: 'Shift+Cmd+W' },
      { type: 'separator' },
      { role: 'front' },
    ],
  }
  return [{ role: 'appMenu' }, { role: 'editMenu' }, view, window]
}
