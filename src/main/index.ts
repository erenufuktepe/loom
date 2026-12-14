import { join } from 'node:path'
import { BrowserWindow, Notification, app, dialog, ipcMain, safeStorage, shell } from 'electron'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { EVENT_CHANNEL } from '@shared/ipc'
import type { LoomEvent } from '@shared/models'
import { LoomServices } from './LoomServices'
import { LoomDatabase } from './db/LoomDatabase'
import { Git } from './git/Git'
import { LocalMachine } from './machines/LocalMachine'
import { WorktreeManager } from './git/WorktreeManager'
import { registerHandlers } from './ipc/registerHandlers'
import { AtlassianMcpClient } from './jira/AtlassianMcpClient'
import { AtlassianOAuthProvider } from './jira/AtlassianOAuthProvider'
import { OAuthCallbackServer } from './jira/OAuthCallbackServer'
import { SecretStore } from './settings/SecretStore'
import { claudeExecutable } from './platform/claudeExecutable'

// Fixed, because the OAuth client is registered with this exact redirect URL.
const OAUTH_CALLBACK_PORT = 47615

class LoomApp {
  private window: BrowserWindow | null = null
  private services: LoomServices | null = null
  private database: LoomDatabase | null = null

  start(): void {
    // A separate data folder for development or tests, so they don't touch your real jobs.
    if (process.env.LOOM_USER_DATA) app.setPath('userData', process.env.LOOM_USER_DATA)
    if (!app.requestSingleInstanceLock()) {
      app.quit()
      return
    }
    app.on('second-instance', () => this.focus())
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin') app.quit()
    })
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) this.createWindow()
    })
    app.on('before-quit', () => {
      this.services?.shutdown()
      this.database?.close()
    })
    void app.whenReady().then(async () => {
      await this.createServices()
      this.createWindow()
    })
  }

  private async createServices(): Promise<void> {
    const userData = app.getPath('userData')
    const machine = new LocalMachine()
    this.database = new LoomDatabase(join(userData, 'loom.db'))
    const secrets = await SecretStore.open(join(userData, 'secrets.bin'), safeStorage)
    const callback = new OAuthCallbackServer(OAUTH_CALLBACK_PORT)
    const oauth = new AtlassianOAuthProvider(secrets, callback.redirectUrl, (url) => void shell.openExternal(url))
    this.services = new LoomServices({
      database: this.database,
      queryFn: query,
      host: {
        emit: (event) => this.emit(event),
        pickFolder: (title) => this.pickFolder(title),
        notify: (title, body) => this.notify(title, body),
        openFolder: (path) => this.openFolder(path),
        confirm: (question) => this.confirm(question),
      },
      atlassian: { mcp: new AtlassianMcpClient(oauth, callback), auth: oauth },
      worktrees: new WorktreeManager(machine, new Git(machine), join(userData, 'worktrees')),
      claudeExecutable: claudeExecutable(app.isPackaged),
    })
    registerHandlers(ipcMain, this.services.handlers())
  }

  private createWindow(): void {
    const window = new BrowserWindow({
      width: 1360,
      height: 880,
      minWidth: 900,
      minHeight: 560,
      show: false,
      title: 'Loom',
      backgroundColor: '#14161a',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    window.once('ready-to-show', () => window.show())
    // Linked folders pick up repos cloned since: once the page can hear about them, then on every focus.
    window.webContents.once('did-finish-load', () => void this.services?.rescan(true))
    window.on('focus', () => void this.services?.rescan())
    window.on('closed', () => {
      if (this.window === window) this.window = null
    })
    // Links open in the browser, never inside the app.
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    window.webContents.on('will-navigate', (event, url) => {
      if (!isSamePage(url, window.webContents.getURL())) event.preventDefault()
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (!app.isPackaged && devUrl) void window.loadURL(devUrl)
    else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
    this.window = window
  }

  private emit(event: LoomEvent): void {
    this.window?.webContents.send(EVENT_CHANNEL, event)
  }

  private async pickFolder(title = 'Add a project folder'): Promise<string | null> {
    const options = { title, properties: ['openDirectory' as const] }
    const result = this.window
      ? await dialog.showOpenDialog(this.window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  }

  private async openFolder(path: string): Promise<void> {
    const failure = await shell.openPath(path)
    if (failure) throw new Error(failure)
  }

  private async confirm(question: { message: string; detail: string; confirmLabel: string }): Promise<boolean> {
    const options = {
      type: 'warning' as const,
      message: question.message,
      detail: question.detail,
      buttons: [question.confirmLabel, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    }
    const { response } = this.window
      ? await dialog.showMessageBox(this.window, options)
      : await dialog.showMessageBox(options)
    return response === 0
  }

  private notify(title: string, body: string): void {
    if (this.window?.isFocused() || !Notification.isSupported()) return
    const notification = new Notification({ title, body })
    notification.on('click', () => this.focus())
    notification.show()
  }

  private focus(): void {
    if (!this.window) return
    if (this.window.isMinimized()) this.window.restore()
    this.window.focus()
  }
}

/** Reloads (and dev-server reloads) stay allowed; anything else would leave the app. */
function isSamePage(target: string, current: string): boolean {
  const a = new URL(target)
  const b = new URL(current)
  return a.protocol === 'file:' ? a.pathname === b.pathname : a.origin === b.origin
}

new LoomApp().start()
