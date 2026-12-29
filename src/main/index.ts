import { join } from 'node:path'
import { homedir, userInfo } from 'node:os'
import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  dialog,
  ipcMain,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron'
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
import { SshServers } from './machines/SshServers'
import { registerHandlers } from './ipc/registerHandlers'
import { AtlassianMcpClient } from './jira/AtlassianMcpClient'
import { AtlassianOAuthProvider } from './jira/AtlassianOAuthProvider'
import { OAuthCallbackServer } from './jira/OAuthCallbackServer'
import { SecretStore } from './settings/SecretStore'
import { SettingsStore } from './settings/SettingsStore'
import { claudeExecutable } from './platform/claudeExecutable'
import { logError } from './platform/errorLog'
import { loginShellPath, withLoginPath, withToolFolders } from './platform/userPath'
import { Attention } from './window/Attention'
import { QuitGuard } from './window/QuitGuard'
import { appMenuTemplate } from './window/appMenu'
import { BADGE_SIZE, badgeBitmap } from './window/badgeIcon'
import { allowsPermission, isSamePage } from './window/pageGuards'
import { MIN_SIZE, WINDOW_KEY, openingBounds, wasMaximized, type WindowState } from './window/windowBounds'
import icon from '../../resources/icon.png?asset'

// Fixed, because the OAuth client is registered with this exact redirect URL.
const OAUTH_CALLBACK_PORT = 47615
// Same as appId in electron-builder.yml, so Windows groups the window and its notifications under Loom.
const APP_ID = 'dev.loom.desktop'
// The only external links main opens on its own: a folder on another machine, in VS Code's Coder or Remote - SSH extension.
const VSCODE_PREFIXES = ['vscode://coder.coder-remote/', 'vscode://vscode-remote/ssh-remote+']
/** Quitting waits at most this long for sign-in tokens to reach the disk. */
const SAVE_ON_QUIT_MS = 3000
/** A page that crashes again within this time isn't reloaded: it would only crash in a loop. */
const CRASH_RELOAD_MS = 30_000

class LoomApp {
  private window: BrowserWindow | null = null
  private services: LoomServices | null = null
  private database: LoomDatabase | null = null
  private machines: MachineRegistry | null = null
  private secrets: SecretStore | null = null
  /** Resolves once PATH is complete: programs (Claude Code, git, gh) run only after that. */
  private programs: Promise<void> = Promise.resolve()
  /** Shown notifications: one that's garbage collected loses its click. */
  private readonly notifications = new Set<Notification>()
  private lastCrashAt = -Infinity
  private warned = false
  private quitting = false
  private readonly quitGuard = new QuitGuard({
    working: () => this.services?.manager.workingCount() ?? 0,
    confirm: (question) => {
      // A dialog over a minimized window wouldn't show.
      if (this.window) this.focus()
      return this.confirm(question)
    },
    quit: () => app.quit(),
  })
  private readonly attention = new Attention((count, more) => this.showAttention(count, more))

  start(): void {
    // A separate data folder for development or tests, so they don't touch your real jobs.
    if (process.env.LOOM_USER_DATA) app.setPath('userData', process.env.LOOM_USER_DATA)
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
    if (!app.requestSingleInstanceLock()) {
      app.quit()
      return
    }
    if (process.platform === 'darwin' && app.isPackaged) {
      this.programs = this.readPath().catch((error: unknown) => this.log("Reading the shell's PATH failed", error))
    }
    app.on('second-instance', () => this.focus())
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin') app.quit()
    })
    // Before the database is open the app is still starting, and makes its first window itself.
    app.on('activate', () => {
      if (this.database && !this.window) this.createWindow()
    })
    app.on('before-quit', (event) => {
      if (!this.quitGuard.allows()) event.preventDefault()
    })
    // Not before-quit: the window is still there then, and its last calls need the database.
    app.on('will-quit', (event) => this.shutdown(event))
    process.on('uncaughtException', (error) => this.unexpected(error))
    process.on('unhandledRejection', (reason) => this.log('Unhandled rejection', reason))
    void app
      .whenReady()
      .then(() => this.open())
      .catch((error: unknown) => {
        // Quit while still starting: the database is closed under it.
        if (this.quitting) return
        this.log("Loom couldn't start", error)
        dialog.showErrorBox("Loom couldn't start", `${messageOf(error)}\n\nDetails are in ${this.logFile()}`)
        app.exit(1)
      })
  }

  /** A Mac app opened from Finder doesn't get the PATH your shell sets up. */
  private async readPath(): Promise<void> {
    process.env.PATH = withToolFolders(process.env.PATH, homedir())
    const login = await loginShellPath(process.env.SHELL || userInfo().shell || '/bin/zsh')
    process.env.PATH = withLoginPath(process.env.PATH, login)
  }

  /** The window opens right away; its first calls wait for the services, which read the system's keychain. */
  private async open(): Promise<void> {
    // A packaged Mac app takes its Dock icon from the bundle; in development Electron's own would show.
    if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(icon)
    session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(allowsPermission(permission)))
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowsPermission(permission))
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(appMenuTemplate({ mac: process.platform === 'darwin', packaged: app.isPackaged })),
    )
    // macOS and Linux; Windows tells the window (session-end).
    powerMonitor.on('shutdown', () => this.quitGuard.systemEnding())
    const database = new LoomDatabase(join(app.getPath('userData'), 'loom.db'))
    this.database = database
    const services = this.createServices(database)
    registerHandlers(
      ipcMain,
      services.then((ready) => ready.handlers()),
      (event) => event.senderFrame !== null && event.senderFrame === this.window?.webContents.mainFrame,
      this.programs,
    )
    this.createWindow()
    await services
    this.refresh(true)
  }

  private shutdown(event: Electron.Event): void {
    this.quitting = true
    this.services?.shutdown()
    this.machines?.closeAll()
    this.database?.close()
    this.services = this.machines = this.database = null
    const { secrets } = this
    this.secrets = null
    if (!secrets?.saving) return
    event.preventDefault()
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, SAVE_ON_QUIT_MS))
    void Promise.race([secrets.flush(), timeout]).then(() => app.exit())
  }

  private async createServices(database: LoomDatabase): Promise<LoomServices> {
    const userData = app.getPath('userData')
    const hosts = new HostStore(database)
    const secrets = await SecretStore.open(join(userData, 'secrets.bin'), safeStorage)
    this.secrets = secrets
    const servers = new SshServers({ secrets })
    // Development only: a local folder stands in for a Coder workspace.
    const fake = !app.isPackaged && process.env.LOOM_FAKE_CODER_ROOT ? fakeCoder(process.env.LOOM_FAKE_CODER_ROOT) : null
    const coder = fake?.cli ?? new CoderCli()
    const machines = new MachineRegistry({
      hosts,
      cli: coder,
      servers,
      local: machineTools(new LocalMachine(), join(userData, 'worktrees')),
      connectTools: fake?.connectTools,
      emit: (state) => this.emit({ type: 'host', state }),
    })
    this.machines = machines
    const callback = new OAuthCallbackServer(OAUTH_CALLBACK_PORT)
    const oauth = new AtlassianOAuthProvider(secrets, callback.redirectUrl, (url) => void shell.openExternal(url))
    const services = new LoomServices({
      database,
      queryFn: query,
      standupFolder: join(userData, 'standup'),
      generalFolder: join(userData, 'general'),
      attachmentsFolder: join(userData, 'attachments'),
      host: {
        emit: (event) => this.emit(event),
        pickFolder: (title) => this.pickFolder(title),
        pickFile: (title) => this.pickFile(title),
        pickSaveFile: (title, name) => this.pickSaveFile(title, name),
        notify: (title, body, jobId) => this.notify(title, body, jobId),
        openFolder: (path) => this.openFolder(path),
        openExternal: (url) => this.openExternal(url),
        confirm: (question) => this.confirm(question),
      },
      atlassian: { mcp: new AtlassianMcpClient(oauth, callback), auth: oauth },
      machines,
      hosts,
      coder,
      servers,
      claudeExecutable: claudeExecutable(app.isPackaged),
      secrets,
    })
    this.services = services
    return services
  }

  /** Workspaces pick up repos cloned since, and other machines get connected: at start, then on every focus. */
  private refresh(atStart = false): void {
    const failed = (error: unknown) => this.log('Refreshing projects failed', error)
    this.services?.rescan(atStart).catch(failed)
    void this.programs.then(() => this.services?.connectMachines(atStart)).catch(failed)
  }

  private createWindow(): BrowserWindow {
    const settings = this.database && new SettingsStore(this.database)
    const stored = settings?.get<unknown>(WINDOW_KEY)
    const window = new BrowserWindow({
      ...openingBounds(stored, screen.getAllDisplays().map((display) => display.workArea)),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: 'Loom',
      autoHideMenuBar: true,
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
    window.once('ready-to-show', () => {
      if (wasMaximized(stored)) window.maximize()
      window.show()
    })
    this.rememberBounds(window)
    window.on('focus', () => {
      if (process.platform === 'win32') window.flashFrame(false)
      this.refresh()
    })
    if (process.platform === 'win32') {
      window.on('query-session-end', () => this.quitGuard.systemEnding())
      window.on('session-end', () => this.quitGuard.systemEnding())
    }
    // Closing the window quits, except on macOS, where Loom and its jobs go on without one.
    window.on('close', (event) => {
      if (process.platform !== 'darwin' && !this.quitGuard.allows()) event.preventDefault()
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
    // Jobs run in this process and go on; the page reads them again when it's back.
    window.webContents.on('render-process-gone', (_event, { reason }) => {
      if (reason === 'clean-exit') return
      this.log('The window crashed', reason)
      const now = Date.now()
      const again = now - this.lastCrashAt < CRASH_RELOAD_MS
      this.lastCrashAt = now
      if (!again && !window.isDestroyed()) window.webContents.reload()
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (!app.isPackaged && devUrl) void window.loadURL(devUrl)
    else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
    this.window = window
    return window
  }

  /** Saved shortly after each move or resize, so a crash or a system shutdown keeps it too. */
  private rememberBounds(window: BrowserWindow): void {
    let timer: NodeJS.Timeout | undefined
    const save = () => {
      clearTimeout(timer)
      if (!this.database || window.isDestroyed()) return
      const state: WindowState = { bounds: window.getNormalBounds(), maximized: window.isMaximized() }
      new SettingsStore(this.database).set(WINDOW_KEY, state)
    }
    const saveSoon = () => {
      clearTimeout(timer)
      timer = setTimeout(save, 500)
    }
    window.on('resize', saveSoon)
    window.on('move', saveSoon)
    window.on('close', save)
    window.on('closed', () => clearTimeout(timer))
  }

  /** How many jobs need you, on the taskbar or Dock icon; on Windows the taskbar button also flashes for a new one. */
  private showAttention(count: number, more: boolean): void {
    if (process.platform !== 'win32') {
      app.setBadgeCount(count)
      return
    }
    if (!this.window || this.window.isDestroyed()) return
    const size = { width: BADGE_SIZE, height: BADGE_SIZE, scaleFactor: 2 }
    const image = count > 0 ? nativeImage.createFromBitmap(badgeBitmap(count), size) : null
    this.window.setOverlayIcon(image, count > 0 ? `${count} ${count === 1 ? 'job needs' : 'jobs need'} you` : '')
    if (more && !this.window.isFocused()) this.window.flashFrame(true)
    else if (count === 0) this.window.flashFrame(false)
  }

  private emit(event: LoomEvent): void {
    this.attention.apply(event)
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send(EVENT_CHANNEL, event)
  }

  /** An error nothing caught. Running jobs go on, so it's logged, and said once. */
  private unexpected(error: unknown): void {
    this.log('Unexpected error', error)
    if (this.warned || !app.isReady()) return
    this.warned = true
    void dialog.showMessageBox({
      type: 'error',
      message: 'Something went wrong in Loom',
      detail: `${messageOf(error)}\n\nYour jobs go on. If something looks stuck, restart Loom. Details are in ${this.logFile()}`,
    })
  }

  private log(context: string, error: unknown): void {
    logError(this.logFile(), context, error)
  }

  private logFile(): string {
    return join(app.getPath('userData'), 'logs', 'main.log')
  }

  private async pickFolder(title = 'Add a repo'): Promise<string | null> {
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

  /** Where to save a Markdown file, `name` being offered. */
  private async pickSaveFile(title: string, name: string): Promise<string | null> {
    const options = { title, defaultPath: name, filters: [{ name: 'Markdown', extensions: ['md'] }] }
    const result = this.window
      ? await dialog.showSaveDialog(this.window, options)
      : await dialog.showSaveDialog(options)
    return result.canceled ? null : result.filePath || null
  }

  private async openFolder(path: string): Promise<void> {
    const failure = await shell.openPath(path)
    if (failure) throw new Error(failure)
  }

  private async openExternal(url: string): Promise<void> {
    if (!VSCODE_PREFIXES.some((prefix) => url.startsWith(prefix))) throw new Error('Loom only opens folders in VS Code.')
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

  private notify(title: string, body: string, jobId: string): void {
    if (this.window?.isFocused() || !Notification.isSupported()) return
    const notification = new Notification({ title, body })
    this.notifications.add(notification)
    notification.on('close', () => this.notifications.delete(notification))
    notification.on('click', () => {
      this.notifications.delete(notification)
      this.focus(jobId)
    })
    notification.show()
  }

  /** Brings the window up, on job `jobId` if given; on macOS the app can be running without one. */
  private focus(jobId?: string): void {
    if (!this.database) return
    if (!this.window) {
      const window = this.createWindow()
      if (jobId) window.webContents.once('did-finish-load', () => this.emit({ type: 'open-job', jobId }))
      return
    }
    if (jobId) this.emit({ type: 'open-job', jobId })
    if (this.window.isMinimized()) this.window.restore()
    this.window.focus()
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

new LoomApp().start()
