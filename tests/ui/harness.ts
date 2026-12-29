import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, expect } from 'vitest'
import type { JiraCard, TranscriptItem } from '@shared/models'
import { LoomDatabase } from '../../src/main/db/LoomDatabase'

const ROOT = resolve(import.meta.dirname, '../..')
/** Screenshots of failed tests, a folder per test file; CI uploads them. */
const SCREENSHOTS = join(ROOT, 'test-results', 'ui')
const ACTION_TIMEOUT_MS = 8_000
// Resolved while the file loads, not in a hook: the first time it downloads Electron, which no test timeout should cut.
const executablePath = createRequire(import.meta.url)('electron') as unknown as string

/** What stands in for the system's dialogs, in the main process: a real one would wait for a click. */
interface FakeDialogs {
  asked: string[]
  /** Whether questions get their first button (yes) or Cancel. */
  yes: boolean
  savePath: string | null
  offeredName: string | null
}

/** The built app on made-up data: its own database, repo and (empty) Claude, GitHub and Coder settings. */
export class TestApp {
  readonly folder = mkdtempSync(join(tmpdir(), 'loom-ui-'))
  readonly repo = join(this.folder, 'demo-app')
  readonly userData = join(this.folder, 'data')
  private readonly screenshots: string
  private readonly problems: string[] = []
  private app: ElectronApplication | null = null
  private current: Page | null = null

  /** `name`: the test file's, as files run side by side. */
  constructor(name: string) {
    this.screenshots = join(SCREENSHOTS, name)
    rmSync(this.screenshots, { recursive: true, force: true })
    for (const name of ['data', 'claude', 'gh', 'coder', 'demo-app']) mkdirSync(join(this.folder, name))
    this.git('init', '-q', '-b', 'main')
    this.git('config', 'core.autocrlf', 'false')
    writeFileSync(join(this.repo, 'index.ts'), 'export const add = (a: number, b: number) => a + b\n')
    writeFileSync(join(this.repo, 'README.md'), '# Demo\n')
    this.git('add', '.')
    this.git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init')
    writeFileSync(join(this.repo, 'index.ts'), 'export const add = (a: number, b: number): number => a + b\n')
  }

  get page(): Page {
    if (!this.current) throw new Error('Loom is not running')
    return this.current
  }

  async start(env: Record<string, string> = {}): Promise<void> {
    // A CI runner has no setuid sandbox helper, and neither it nor a Mac should ask for a keychain.
    const flags = { linux: ['--no-sandbox', '--password-store=basic'], darwin: ['--use-mock-keychain'] }
    const args = [...(flags[process.platform as keyof typeof flags] ?? []), ROOT]
    this.app = await _electron.launch({ executablePath, args, env: { ...this.env(), ...env } })
    await this.keepApart()
    this.current = await this.app.firstWindow()
    this.current.setDefaultTimeout(ACTION_TIMEOUT_MS)
    this.current.on('pageerror', (error) => this.problems.push(`page error: ${error.stack ?? error.message}`))
    this.current.on('crash', () => this.problems.push('the page crashed'))
    this.current.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(`console error: ${message.text()}`)
    })
  }

  async stop(): Promise<void> {
    if (this.app) await this.answerDialogs({ yes: true })
    await this.app?.close()
    this.app = this.current = null
  }

  /** Asks the app to quit, as its menu does, or its window to close; it may ask first. */
  async askToQuit(how: 'quit' | 'close window' = 'quit'): Promise<void> {
    await this.main.evaluate(({ app, BrowserWindow }, closing) => {
      if (closing) BrowserWindow.getAllWindows()[0]!.close()
      // After this call has answered: the process may be gone right after.
      else setImmediate(() => app.quit())
    }, how === 'close window')
  }

  /** Quits, answering its question with yes, and waits until the process is gone. */
  async quit(): Promise<void> {
    await this.answerDialogs({ yes: true })
    const gone = this.main.waitForEvent('close')
    await this.askToQuit()
    await gone
    this.app = this.current = null
  }

  /** How the next dialogs are answered. */
  async answerDialogs(answer: Partial<Pick<FakeDialogs, 'yes' | 'savePath'>>): Promise<void> {
    await this.main.evaluate((_electron, patch) => {
      Object.assign((globalThis as unknown as { dialogs: FakeDialogs }).dialogs, patch)
    }, answer)
  }

  /** The questions asked so far, and the file name last offered for saving. */
  dialogs(): Promise<FakeDialogs> {
    return this.main.evaluate(() => (globalThis as unknown as { dialogs: FakeDialogs }).dialogs)
  }

  async dispose(): Promise<void> {
    await this.stop()
    rmSync(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }

  /** Everything that went wrong since the last call: page and console errors, broken views, main's error log. */
  async takeProblems(): Promise<string[]> {
    const found = this.problems.splice(0)
    if (this.current) {
      const broken = await this.current.getByText(/^Something broke/).allTextContents()
      found.push(...broken.map((text) => `broken view: ${text}`))
    }
    const log = join(this.userData, 'logs', 'main.log')
    if (existsSync(log)) {
      found.push(`main process: ${readFileSync(log, 'utf8')}`)
      rmSync(log)
    }
    return found
  }

  async screenshot(name: string): Promise<void> {
    await this.current?.screenshot({ path: join(this.screenshots, `${name.replace(/[^\w]+/g, '-')}.png`) })
  }

  /** Adds the demo repo and its jobs to the database; Loom must not be running. */
  seed(jobs: SeedJob[]): void {
    const database = new LoomDatabase(join(this.userData, 'loom.db'))
    const now = Date.now()
    database.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run('p1', 'demo-app', this.repo, now)
    const addJob = database.prepare(
      `INSERT INTO jobs (id, project_id, title, title_source, kind, status, created_at, updated_at, turn_started_at,
        last_outcome, model, effort, mode) VALUES (?, 'p1', ?, 'user', 'chat', ?, ?, ?, ?, ?, 'opus', 'medium', 'auto')`,
    )
    const addItem = database.prepare('INSERT INTO transcript_items (job_id, seq, json) VALUES (?, ?, ?)')
    database.transaction(() => {
      jobs.forEach(({ title, failed, items }, index) => {
        const at = now - (index + 1) * 60_000
        addJob.run(`j${index}`, title, failed ? 'failed' : 'idle', at, at, at, failed ? 'failed' : 'done')
        items.forEach((item, seq) => addItem.run(`j${index}`, seq + 1, JSON.stringify(item)))
      })
    })
    database.close()
  }

  /** Signs in to a made-up Jira with these cards; it refuses to move a card to `refused`. */
  async connectJira(cards: JiraCard[], refused: string): Promise<void> {
    await this.main.evaluate(
      ({ ipcMain, BrowserWindow }, { cards, refused }) => {
        const answer = (channel: string, reply: (...args: string[]) => unknown) => {
          ipcMain.removeHandler(channel)
          ipcMain.handle(channel, async (_event, ...args: string[]) => reply(...args))
        }
        answer('jira.cards', () => cards)
        answer('jira.moveTo', (key, status) => {
          if (status === refused) throw new Error(`There's no step to ${status} for ${key}.`)
          const target = cards.find((card) => card.status === status)
          const card = cards.find((other) => other.key === key)
          if (card && target) Object.assign(card, { status, stage: target.stage })
        })
        const site = { id: 'x', name: 'example', url: 'https://example.atlassian.net' }
        const event = { type: 'jira', status: { state: 'connected', site } }
        BrowserWindow.getAllWindows()[0]!.webContents.send('loom:event', event)
      },
      { cards, refused },
    )
  }

  /** The menu's items that close the window, with their keys: the tests' key presses never reach the menu itself. */
  closeKeys(): Promise<(string | null)[]> {
    return this.main.evaluate(({ Menu }) => {
      const items = (menu: Electron.Menu | null | undefined): Electron.MenuItem[] =>
        menu?.items.flatMap((item) => [item, ...items(item.submenu)]) ?? []
      return items(Menu.getApplicationMenu())
        .filter((item) => item.role === 'close')
        .map((item) => item.accelerator?.toString() ?? null)
    })
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.repo, encoding: 'utf8' })
  }

  private get main(): ElectronApplication {
    if (!this.app) throw new Error('Loom is not running')
    return this.app
  }

  /**
   * Keeps the app and your desktop out of each other's way: its dialogs are answered here, it shows no notifications,
   * and its windows don't see your mouse or take the focus, both of which would disarm a "Delete job?".
   */
  private async keepApart(): Promise<void> {
    await this.main.evaluate(({ app, dialog, BrowserWindow, Notification }) => {
      const detach = (window: Electron.BrowserWindow) => {
        window.setIgnoreMouseEvents(true)
        window.setFocusable(false)
      }
      BrowserWindow.getAllWindows().forEach(detach)
      app.on('browser-window-created', (_event, window) => detach(window))
      Notification.isSupported = () => false
      const dialogs: FakeDialogs = { asked: [], yes: false, savePath: null, offeredName: null }
      Object.assign(globalThis, { dialogs })
      // The window comes first when there is one.
      dialog.showMessageBox = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions
        dialogs.asked.push(options.message)
        return { response: dialogs.yes ? 0 : (options.cancelId ?? 0), checkboxChecked: false }
      }
      dialog.showSaveDialog = async (...args: unknown[]) => {
        dialogs.offeredName = (args.at(-1) as Electron.SaveDialogOptions).defaultPath ?? null
        return { canceled: dialogs.savePath === null, filePath: dialogs.savePath ?? '' }
      }
    })
  }

  /** Nothing of yours: no tokens or keys from the environment, and every tool's settings folder is an empty one. */
  private env(): Record<string, string> {
    const kept = Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !/^(ANTHROPIC|CLAUDE|LOOM|GH|GITHUB|CODER|ELECTRON|VITEST|NODE_OPTIONS)(_|$)/i.test(entry[0]),
    )
    return {
      ...Object.fromEntries(kept),
      LOOM_USER_DATA: this.userData,
      LOOM_FAKE_CLAUDE: join(import.meta.dirname, 'fakeClaude.mjs'),
      CLAUDE_CONFIG_DIR: join(this.folder, 'claude'),
      GH_CONFIG_DIR: join(this.folder, 'gh'),
      CODER_CONFIG_DIR: join(this.folder, 'coder'),
    }
  }
}

export interface SeedJob {
  title: string
  failed?: boolean
  items: TranscriptItem[]
}

/** One finished turn, five items long. */
export function turn(n: number): TranscriptItem[] {
  return [
    { kind: 'user', text: `Question ${n}: how does add work?` },
    { kind: 'tool-use', id: `t${n}`, name: 'Read', input: { file_path: 'index.ts' } },
    { kind: 'tool-result', toolUseId: `t${n}`, text: 'export const add…', isError: false },
    {
      kind: 'assistant',
      text: `## Answer ${n}\n\n\`add\` sums **two** numbers:\n\n\`\`\`ts\nconst x = add(1, ${n})\n\`\`\`\n\n| a | b |\n|---|---|\n| 1 | ${n} |\n`,
    },
    { kind: 'result', isError: false, durationMs: 4200, costUsd: 0 },
  ]
}

/** The app for a whole test file, whose tests run in order and build on each other. */
export function testApp(name: string, start: (loom: TestApp) => Promise<void>): TestApp {
  const loom = new TestApp(name)
  beforeAll(() => start(loom))
  afterAll(() => loom.dispose())
  afterEach(async ({ task }) => {
    const problems = await loom.takeProblems()
    if (problems.length > 0 || task.result?.state === 'fail') await loom.screenshot(task.name)
    expect(problems).toEqual([])
  })
  return loom
}

/** What the tests do in the app again and again. */
export function actions(loom: TestApp) {
  const sidebar = () => loom.page.getByRole('navigation', { name: 'Loom' })
  const messageBox = () => loom.page.getByLabel('Message', { exact: true })
  const jobRow = (title: string) => sidebar().locator('.app-job', { hasText: title })
  return {
    sidebar,
    messageBox,
    jobRow,
    nav: (name: string) => sidebar().getByRole('button', { name: new RegExp(`^${name}`) }).first(),
    heading: (name: string | RegExp) => loom.page.locator('main').getByRole('heading', { name }).first(),
    activeTab: () => loom.page.locator('.tab-strip').getByRole('tab', { selected: true }),
    openJob: async (title: string) => {
      await jobRow(title).click()
      await loom.page.getByRole('heading', { level: 1, name: title }).waitFor()
    },
    /** Opens an empty chat in the demo repo; its first message starts a job with that title. */
    newChat: async () => {
      await sidebar().getByRole('button', { name: 'New chat in demo-app' }).click({ force: true })
      await loom.page.locator('main').getByRole('heading', { name: 'New chat' }).first().waitFor()
    },
    send: async (text: string) => {
      await messageBox().fill(text)
      await loom.page.getByRole('button', { name: 'Send', exact: true }).click()
    },
    /** Attached is enough: a finished turn's line is there for screen readers only. */
    status: (text: string | RegExp) =>
      loom.page.locator('.status-line', { hasText: text }).waitFor({ state: 'attached' }),
  }
}
