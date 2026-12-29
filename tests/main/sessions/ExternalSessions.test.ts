import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { projectFolderName } from '../../../src/main/agent/SessionTitles'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import { ExternalSessions, IMPORT_LIMIT } from '../../../src/main/sessions/ExternalSessions'

const line = (value: object) => JSON.stringify(value)
const prompt = (text: string, extra: object = {}) =>
  line({ type: 'user', gitBranch: 'main', message: { role: 'user', content: text }, ...extra })
const reply = (text: string) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } })

/** This computer, with its home in a temp folder. */
class HomeMachine extends LocalMachine {
  constructor(private readonly home: string) {
    super()
  }
  override homeDir(): Promise<string> {
    return Promise.resolve(this.home)
  }
}

/** A workspace: the same temp home, read through its shell commands (real `sh`). */
class ShellWorkspace extends HomeMachine {
  override readonly hostId = 'h1' as unknown as null
}

const REPO = '/work/app'

describe.each([
  ['this computer', (home: string) => new HomeMachine(home)],
  ['a workspace', (home: string) => new ShellWorkspace(home)],
])('ExternalSessions on %s', (_name, makeMachine) => {
  let home: string
  let folder: string
  let known: Set<string>
  let sessions: ExternalSessions

  const write = (id: string, lines: string[], mtimeSeconds: number) => {
    const file = join(folder, `${id}.jsonl`)
    writeFileSync(file, lines.join('\n') + '\n')
    utimesSync(file, mtimeSeconds, mtimeSeconds)
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'loom-home-'))
    folder = join(home, '.claude', 'projects', projectFolderName(REPO))
    mkdirSync(folder, { recursive: true })
    known = new Set()
    const machine = makeMachine(home)
    sessions = new ExternalSessions({ machine: () => Promise.resolve(machine), knownSessionIds: () => known })
  })

  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it("lists the repo's sessions Loom didn't start, newest first", async () => {
    write('old', [prompt('Old work'), line({ type: 'ai-title', aiTitle: 'Old title' })], 1_000)
    write('new', [prompt('New work', { gitBranch: 'feat' })], 2_000)
    write('loom', [prompt('Started in Loom')], 3_000)
    write('empty', [line({ type: 'summary', summary: 'x' })], 4_000)
    known.add('loom')
    const list = await sessions.list({ path: REPO, hostId: null })
    expect(list).toEqual([
      { sessionId: 'new', title: null, firstPrompt: 'New work', branch: 'feat', lastActiveAt: 2_000_000 },
      { sessionId: 'old', title: 'Old title', firstPrompt: 'Old work', branch: 'main', lastActiveAt: 1_000_000 },
    ])
  })

  it("doesn't let Loom's own sessions crowd out the others", async () => {
    write('outside', [prompt('Mine')], 1_000)
    for (let i = 0; i < 50; i++) {
      write(`loom-${i}`, [prompt('Loom')], 2_000 + i)
      known.add(`loom-${i}`)
    }
    expect((await sessions.list({ path: REPO, hostId: null })).map((row) => row.sessionId)).toEqual(['outside'])
  })

  it('reads the title from the end of a long session', async () => {
    const lines = [prompt('First'), ...Array.from({ length: 100 }, () => reply('x')), line({ type: 'custom-title', customTitle: 'Named' })]
    write('s1', lines, 1_000)
    await expect(sessions.list({ path: REPO, hostId: null })).resolves.toMatchObject([{ title: 'Named', firstPrompt: 'First' }])
  })

  it('lists nothing when the repo has no Claude Code folder', async () => {
    await expect(sessions.list({ path: '/work/other', hostId: null })).resolves.toEqual([])
  })

  it("reads a session's conversation", async () => {
    write('s1', [prompt('Fix it'), reply('Done.')], 1_000)
    await expect(sessions.transcript({ path: REPO, hostId: null }, 's1')).resolves.toEqual([
      { kind: 'user', text: 'Fix it' },
      { kind: 'assistant', text: 'Done.' },
    ])
  })

  it('reads only the end of a very long session, and says so', async () => {
    const filler = reply('x'.repeat(1024))
    const lines = [prompt('First'), ...Array.from({ length: Math.ceil(IMPORT_LIMIT / filler.length) + 10 }, () => filler), reply('Last')]
    write('long', lines, 1_000)
    const items = await sessions.transcript({ path: REPO, hostId: null }, 'long')
    expect(items[0]).toEqual({ kind: 'error', message: 'Earlier messages of this Claude Code chat are not shown.' })
    expect(items.some((item) => item.kind === 'user' && item.text === 'First')).toBe(false)
    expect(items.at(-1)).toEqual({ kind: 'assistant', text: 'Last' })
  })

  it('refuses a session id that is not a plain id', async () => {
    await expect(sessions.transcript({ path: REPO, hostId: null }, '../x')).rejects.toThrow(/session/)
  })
})
