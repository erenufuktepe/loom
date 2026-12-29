import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import type { TranscriptItem } from '@shared/models'
import { LoomDatabase } from '../../src/main/db/LoomDatabase'

const ROOT = resolve(import.meta.dirname, '../..')
/** Screenshots of failed tests; CI uploads the folder. */
const SCREENSHOTS = join(ROOT, 'test-results', 'ui')
const ACTION_TIMEOUT_MS = 8_000
// Resolved while the file loads, not in a hook: the first time it downloads Electron, which no test timeout should cut.
const executablePath = createRequire(import.meta.url)('electron') as unknown as string

/** The built app on made-up data: its own database, repo and (empty) Claude, GitHub and Coder settings. */
export class TestApp {
  readonly folder = mkdtempSync(join(tmpdir(), 'loom-ui-'))
  readonly repo = join(this.folder, 'demo-app')
  private readonly userData = join(this.folder, 'data')
  private readonly problems: string[] = []
  private app: ElectronApplication | null = null
  private current: Page | null = null

  constructor() {
    rmSync(SCREENSHOTS, { recursive: true, force: true })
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
    this.current = await this.app.firstWindow()
    this.current.setDefaultTimeout(ACTION_TIMEOUT_MS)
    this.current.on('pageerror', (error) => this.problems.push(`page error: ${error.stack ?? error.message}`))
    this.current.on('crash', () => this.problems.push('the page crashed'))
    this.current.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(`console error: ${message.text()}`)
    })
  }

  async stop(): Promise<void> {
    await this.app?.close()
    this.app = this.current = null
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
    await this.current?.screenshot({ path: join(SCREENSHOTS, `${name.replace(/[^\w]+/g, '-')}.png`) })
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

  private git(...args: string[]): void {
    execFileSync('git', args, { cwd: this.repo })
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
