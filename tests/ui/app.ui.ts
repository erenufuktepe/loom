import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { THEMES } from '../../src/renderer/src/state/theme'
import { TestApp, turn } from './harness'

const loom = new TestApp()

// One app for the whole file, so the tests run in order and build on each other.
beforeAll(() => loom.start({ LOOM_FAKE_CLAUDE_LOGGED_OUT: '1' }))
afterAll(() => loom.dispose())
afterEach(async ({ task }) => {
  const problems = await loom.takeProblems()
  if (problems.length > 0 || task.result?.state === 'fail') await loom.screenshot(task.name)
  expect(problems).toEqual([])
})

const sidebar = () => loom.page.getByRole('navigation', { name: 'Loom' })
const nav = (name: string) => sidebar().getByRole('button', { name: new RegExp(`^${name}`) }).first()
const heading = (name: string | RegExp) => loom.page.locator('main').getByRole('heading', { name }).first()
const openJob = async (title: string) => {
  await sidebar().locator('.app-job', { hasText: title }).click()
  await loom.page.getByRole('heading', { level: 1, name: title }).waitFor()
}
const send = async (text: string) => {
  await loom.page.getByLabel('Message', { exact: true }).fill(text)
  await loom.page.getByRole('button', { name: 'Send', exact: true }).click()
}
const status = (text: string | RegExp) => loom.page.locator('.workspace-status', { hasText: text }).waitFor()
const readRepo = (path: string) => readFileSync(join(loom.repo, path), 'utf8')

/** Types at the start of the open editor and saves; the Save button turns off once it's on disk. */
const typeAndSave = async (editor: string, text: string) => {
  const content = loom.page.locator(`${editor} .cm-content[contenteditable=true]`)
  await content.click()
  await content.press('ControlOrMeta+Home')
  await loom.page.keyboard.type(text)
  const save = loom.page.locator('.work-view').getByTitle(/^Save/)
  await expect.poll(() => save.isEnabled()).toBe(true)
  await loom.page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => save.isDisabled()).toBe(true)
}

describe('Loom', () => {
  it('opens on an empty database, logged out', async () => {
    await loom.page.getByRole('button', { name: 'Continue anyway' }).click()
    await loom.page.locator('.home').waitFor()
    await loom.stop()
  })

  it('starts on Home with the stored jobs', async () => {
    loom.seed([
      { title: 'Add a subtract helper', items: turn(1) },
      { title: 'Long conversation', items: Array.from({ length: 400 }, (_, i) => turn(i + 1)).flat() },
      { title: 'Fix the flaky parser', failed: true, items: [...turn(1), { kind: 'error', message: 'Process exited with code 1' }] },
    ])
    await loom.start()
    await loom.page.locator('.home').waitFor()
    await expect.poll(() => sidebar().locator('.app-job').count()).toBe(3)
  })

  it('opens a job, a failed job and a 2000-item job', async () => {
    await openJob('Add a subtract helper')
    await loom.page.getByRole('heading', { name: 'Answer 1' }).waitFor()
    await openJob('Fix the flaky parser')
    await loom.page.getByText('Process exited with code 1').waitFor()
    await openJob('Long conversation')
    await loom.page.getByRole('heading', { name: 'Answer 400' }).waitFor()
  })

  it('opens every page', async () => {
    for (const page of ['Watch', 'Board', 'Repos', 'Chats']) {
      await nav(page).click()
      await heading(page).waitFor()
    }
    await nav('New job').click()
    await loom.page.getByLabel('Message', { exact: true }).waitFor()
    await sidebar().getByTitle('Add a project folder').click()
    await loom.page.locator('.location-picker').waitFor()
    await nav('Home').click()
    await loom.page.getByRole('button', { name: 'Job in a repo…' }).click()
    await heading('New job').waitFor()
  })

  it('edits and saves a diff and a file', async () => {
    await openJob('Add a subtract helper')
    const work = loom.page.getByRole('region', { name: 'Work' })
    await work.locator('.work-row', { hasText: 'index.ts' }).click()
    await typeAndSave('.diff-editor', '// from the diff\n')
    expect(readRepo('index.ts')).toMatch(/^\/\/ from the diff\nexport const add/)
    await work.getByRole('tab', { name: 'Files' }).click()
    await work.locator('.work-row', { hasText: 'README.md' }).click()
    await typeAndSave('.code-editor', 'From the editor\n')
    expect(readRepo('README.md')).toBe('From the editor\n# Demo\n')
  })

  it('starts a chat, streams the reply and asks before an edit', async () => {
    await sidebar().getByRole('button', { name: 'New chat in demo-app' }).click({ force: true })
    await heading('New chat').waitFor()
    await send('hello there')
    await loom.page.getByText('You said: hello there').waitFor()
    await status(/done/i)
    await send('please edit the file')
    const card = loom.page.getByRole('alertdialog', { name: 'Allow Edit?' })
    await card.getByRole('button', { name: 'Allow', exact: true }).click()
    await loom.page.getByText('The edit is finished.').waitFor()
    await status(/done/i)
  })

  it('shows a working job in every theme, then stops it', async () => {
    await send('keep working')
    await loom.page.getByText('Still going…').waitFor()
    for (const theme of [...THEMES.slice(1), THEMES[0]!]) {
      await sidebar().getByRole('button', { name: 'Theme' }).click()
      await loom.page.getByRole('menuitemradio', { name: theme.label }).click()
      if (theme.id === 'spell') await loom.page.getByRole('button', { name: 'Done', exact: true }).click()
      expect(await loom.page.locator('html').getAttribute('data-theme')).toBe(theme.id)
      await nav('Home').click()
      await loom.page.locator('.home-section', { hasText: 'Working' }).getByText('hello there').waitFor()
      await nav('Watch').click()
      await loom.page.locator('.watch-tile', { hasText: 'Still going…' }).waitFor()
      await openJob('hello there')
      expect(await loom.takeProblems(), theme.label).toEqual([])
    }
    await loom.page.locator('.workspace-head').getByRole('button', { name: 'Stop' }).click()
    await status(/stopped/i)
  })

  it('keeps jobs, replies and the theme over a restart', async () => {
    await sidebar().getByRole('button', { name: 'Theme' }).click()
    await loom.page.getByRole('menuitemradio', { name: 'Hyperspace' }).click()
    await loom.stop()
    await loom.start()
    await expect.poll(() => sidebar().locator('.app-job').count()).toBe(4)
    expect(await loom.page.locator('html').getAttribute('data-theme')).toBe('hyper')
    await openJob('hello there')
    await loom.page.getByText('The edit is finished.').waitFor()
  })
})
