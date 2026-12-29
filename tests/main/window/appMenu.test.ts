import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { appMenuTemplate } from '../../../src/main/window/appMenu'

const items = (template: MenuItemConstructorOptions[]) =>
  template.flatMap((menu) => [menu, ...(Array.isArray(menu.submenu) ? menu.submenu : [])])
const roles = (mac: boolean, packaged: boolean) => items(appMenuTemplate({ mac, packaged })).map((item) => item.role)

describe('appMenuTemplate', () => {
  it('never closes the window with Ctrl/Cmd+W', () => {
    // Electron gives these roles that key unless told otherwise.
    for (const packaged of [true, false]) {
      expect(roles(false, packaged)).not.toContain('close')
      for (const mac of [true, false]) {
        const template = appMenuTemplate({ mac, packaged })
        expect(template.some((item) => item.role === 'fileMenu' || item.role === 'windowMenu')).toBe(false)
      }
    }
    const close = items(appMenuTemplate({ mac: true, packaged: true })).find((item) => item.role === 'close')
    expect(close?.accelerator).toBe('Shift+Cmd+W')
  })

  it('has the app, edit and window menus macOS needs, and edit, zoom, full screen and quit elsewhere', () => {
    expect(roles(true, true)).toEqual(expect.arrayContaining(['appMenu', 'editMenu', 'window', 'minimize', 'zoomIn', 'togglefullscreen']))
    expect(roles(false, true)).toEqual(expect.arrayContaining(['quit', 'editMenu', 'resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen']))
  })

  it('offers reload and DevTools only in development', () => {
    for (const mac of [true, false]) {
      expect(roles(mac, false)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
      for (const role of ['reload', 'forceReload', 'toggleDevTools']) expect(roles(mac, true)).not.toContain(role)
    }
  })
})
