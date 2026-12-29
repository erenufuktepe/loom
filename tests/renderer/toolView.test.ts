import { describe, expect, it } from 'vitest'
import type { PermissionRequest } from '@shared/models'
import { approvalView, shownPath, stepTarget, toolName, toolView } from '../../src/renderer/src/state/toolView'

const ask = (toolName: string, input: Record<string, unknown>, extra: Partial<PermissionRequest> = {}) =>
  approvalView({ id: 'r', jobId: 'j', toolName, input, ...extra }, '/work/app')

describe('approvalView', () => {
  it('shows a command with what Claude says it does, and how else it runs', () => {
    expect(ask('Bash', { command: 'npm test', description: 'Run the tests', run_in_background: true })).toMatchObject({
      question: 'Run this command?',
      note: 'Run the tests',
      body: { kind: 'command', command: 'npm test' },
      fields: [{ label: 'Run in background', value: 'Yes' }],
      allowAll: 'Allow all commands for this job',
    })
  })

  it('shows an edit as a diff, and a file outside the job in full', () => {
    const edit = { old_string: 'a', new_string: 'b', replace_all: false }
    expect(ask('Edit', { file_path: '/work/app/src/a.ts', ...edit })).toMatchObject({
      question: 'Edit a.ts?',
      body: { kind: 'diff', path: 'src/a.ts', edits: [[{ kind: 'removed', text: 'a' }, { kind: 'added', text: 'b' }]] },
      fields: [],
    })
    expect(ask('Edit', { file_path: '/etc/hosts', ...edit }).body).toMatchObject({ path: '/etc/hosts' })
    expect(ask('Edit', { file_path: '/etc/hosts', ...edit, replace_all: true }).fields).toEqual([
      { label: 'Replace all', value: 'Yes' },
    ])
  })

  it('shows a new file, an address, a search and a plan', () => {
    expect(ask('Write', { file_path: '/work/app/n.md', content: '# N' })).toMatchObject({
      question: 'Write n.md?',
      body: { kind: 'file', path: 'n.md', text: '# N' },
    })
    expect(ask('WebFetch', { url: 'https://example.com', prompt: 'Why?' })).toMatchObject({
      body: { kind: 'line', text: 'https://example.com' },
      fields: [{ label: 'Prompt', value: 'Why?' }],
    })
    expect(ask('WebSearch', { query: 'loom' }).body).toEqual({ kind: 'line', text: 'loom' })
    expect(ask('ExitPlanMode', { plan: '1. Do it' })).toMatchObject({ body: { kind: 'markdown' }, allowAll: null })
  })

  it('lists everything another tool was given, and offers the raw input', () => {
    const view = ask('mcp__claude_ai_Gmail__create_draft', { toAddress: ['a@example.com'], draft: false, meta: { a: 1 } })
    expect(view).toMatchObject({
      question: 'Use “Create draft” from Gmail?',
      known: false,
      allowAll: 'Allow this tool for this job',
      fields: [
        { label: 'To address', value: 'a@example.com' },
        { label: 'Draft', value: 'No' },
        { label: 'Meta', value: '{\n  "a": 1\n}' },
      ],
    })
  })

  it("uses the asker's own question for a tool Loom doesn't know", () => {
    expect(ask('Start job', { repo: 'app' }, { title: 'Start a job in app on fix' })).toMatchObject({
      question: 'Start a job in app on fix',
      allowAll: 'Allow all new jobs from this chat',
    })
  })
})

describe('toolView', () => {
  it('falls back to the fields when an input has another shape', () => {
    expect(toolView('Edit', { file_path: 'a.ts' })).toMatchObject({ body: null, known: false })
    expect(toolView('MultiEdit', { file_path: 'a.ts', edits: 'x' }).body).toBeNull()
    expect(toolView('Bash', null)).toEqual({ body: null, note: null, fields: [], known: false })
  })

  it('leaves the input as it was', () => {
    const input = { command: 'ls' }
    toolView('Bash', input)
    expect(input).toEqual({ command: 'ls' })
  })
})

describe('shownPath', () => {
  it('starts at the job folder, in either case and with either slash on Windows', () => {
    expect(shownPath('C:\\Work\\app\\src\\a.ts', 'c:/work/app')).toBe('src\\a.ts')
    expect(shownPath('/work/app/a.ts', '/work/app/')).toBe('a.ts')
  })

  it('keeps a path outside it, or one that may lead out', () => {
    expect(shownPath('/work/app-2/a.ts', '/work/app')).toBe('/work/app-2/a.ts')
    expect(shownPath('/work/app/../secret', '/work/app')).toBe('/work/app/../secret')
    expect(shownPath('/Work/app/a.ts', '/work/app')).toBe('/Work/app/a.ts')
    expect(shownPath('/a.ts', null)).toBe('/a.ts')
  })
})

describe('names', () => {
  it('says a tool of a server in words', () => {
    expect(toolName('mcp__plugin_jira_atlassian__getJiraIssue')).toEqual({ label: 'Get jira issue', server: 'jira atlassian' })
    expect(toolName('Bash')).toEqual({ label: 'Bash', server: null })
  })

  it('shortens a file in a row, but not a command', () => {
    expect(stepTarget({ file_path: '/work/app/a.ts' }, '/work/app')).toBe('a.ts')
    expect(stepTarget({ command: 'cat /work/app/a.ts' }, '/work/app')).toBe('cat /work/app/a.ts')
    expect(stepTarget(null, '/work/app')).toBe('')
  })
})
