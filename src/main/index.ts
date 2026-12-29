import { join } from 'node:path'
import { BrowserWindow, Notification, app, dialog, ipcMain, safeStorage, shell } from 'electron'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { EVENT_CHANNEL } from '@shared/ipc'
import type { LoomEvent } from '@shared/models'
import { LoomServices } from './LoomServices'
import { LoomDatabase } from './db/LoomDatabase'
import { CoderCli } from './machines/CoderCli'
import { HostStore } from './machines/HostStore'
import { LocalMachine } from './machines/LocalMachine'
import { MachineRegistry, machineTools } from './machines/MachineRegistry'
import { fakeCoder } from './machines/fakeCoder'
import { registerHandlers } from './ipc/registerHandlers'
import { AtlassianMcpClient } from './jira/AtlassianMcpClient'
import { AtlassianOAuthProvider } from './jira/AtlassianOAuthProvider'
import { OAuthCallbackServer } from './jira/OAuthCallbackServer'
import { SecretStore } from './settings/SecretStore'
import { claudeExecutable } from './platform/claudeExecutable'
import icon from '../../resources/icon.png?asset'

// Fixed, because the OAuth client is registered with this exact redirect URL.
const OAUTH_CALLBACK_PORT = 47615
// Same as appId in electron-builder.yml, so Windows groups the window and its notifications under Loom.
const APP_ID = 'dev.loom.desktop'
// The only external links main opens on its own: a workspace folder in VS Code's Coder extension.
const CODER_VSCODE_PREFIX = 'vscode://coder.coder-remote/'

class LoomApp {
  private window: BrowserWindow | null = null
  private services: LoomServices | null = null
  private database: LoomDatabase | null = null
  private machines: MachineRegistry | null = null

  start(): void {
    // A separate data folder for development or tests, so they don't touch your real jobs.
    if (process.env.LOOM_USER_DATA) app.setPath('userData', process.env.LOOM_USER_DATA)
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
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
      this.machines?.closeAll()
      this.database?.close()
    })
    void app.whenReady().then(async () => {
      // A packaged Mac app takes its Dock icon from the bundle; in development Electron's own would show.
      if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(icon)
      await this.createServices()
      this.createWindow()
    })
  }

  private async createServices(): Promise<void> {
    const userData = app.getPath('userData')
    this.database = new LoomDatabase(join(userData, 'loom.db'))
    const hosts = new HostStore(this.database)
    // Development only: a local folder stands in for a Coder workspace.
    const fake = !app.isPackaged && process.env.LOOM_FAKE_CODER_ROOT ? fakeCoder(process.env.LOOM_FAKE_CODER_ROOT) : null
    const coder = fake?.cli ?? new CoderCli()
    this.machines = new MachineRegistry({
      hosts,
      cli: coder,
      local: machineTools(new LocalMachine(), join(userData, 'worktrees')),
      connectTools: fake?.connectTools,
      emit: (state) => this.emit({ type: 'host', state }),
    })
    const secrets = await SecretStore.open(join(userData, 'secrets.bin'), safeStorage)
    const callback = new OAuthCallbackServer(OAUTH_CALLBACK_PORT)
    const oauth = new AtlassianOAuthProvider(secrets, callback.redirectUrl, (url) => void shell.openExternal(url))
    this.services = new LoomServices({
      database: this.database,
      queryFn: query,
      standupFolder: join(userData, 'standup'),
      generalFolder: join(userData, 'general'),
      attachmentsFolder: join(userData, 'attachments'),
      host: {
        emit: (event) => this.emit(event),
        pickFolder: (title) => this.pickFolder(title),
        pickFile: (title) => this.pickFile(title),
        notify: (title, body) => this.notify(title, body),
        openFolder: (path) => this.openFolder(path),
        openExternal: (url) => this.openExternal(url),
        confirm: (question) => this.confirm(question),
      },
      atlassian: { mcp: new AtlassianMcpClient(oauth, callback), auth: oauth },
      machines: this.machines,
      hosts,
      coder,
      claudeExecutable: claudeExecutable(app.isPackaged),
      secrets,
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
      icon,
      backgroundColor: '#14161a',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      // Centred in the renderer's 32px title bar strip (.titlebar), as in VS Code.
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 10 } } : {}),
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    window.once('ready-to-show', () => window.show())
    // Linked folders pick up repos cloned since: once the page can hear about them, then on every focus.
    window.webContents.once('did-finish-load', () => {
      void this.services?.rescan(true)
      void this.services?.connectWorkspaces(true)
    })
    window.on('focus', () => {
      void this.services?.rescan()
      void this.services?.connectWorkspaces()
    })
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

  private async pickFile(title = 'Choose a file'): Promise<string | null> {
    const options = { title, properties: ['openFile' as const, 'showHiddenFiles' as const] }
    const result = this.window
      ? await dialog.showOpenDialog(this.window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  }

  private async openFolder(path: string): Promise<void> {
    const failure = await shell.openPath(path)
    if (failure) throw new Error(failure)
  }

  private async openExternal(url: string): Promise<void> {
    if (!url.startsWith(CODER_VSCODE_PREFIX)) throw new Error('Loom only opens workspace folders in VS Code.')
    await shell.openExternal(url)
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
