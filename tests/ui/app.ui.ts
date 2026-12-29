import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEMES } from '../../src/renderer/src/state/theme'
import { actions, testApp, turn } from './harness'

const loom = testApp('app', (app) => app.start({ LOOM_FAKE_CLAUDE_LOGGED_OUT: '1' }))
const { sidebar, nav, heading, openJob, newChat, send, status } = actions(loom)
const readRepo = (path: string) => readFileSync(join(loom.repo, path), 'utf8')

/** Types at the start of the open editor and saves; the Save button goes once it's on disk. */
const typeAndSave = async (editor: string, text: string) => {
  const content = loom.page.locator(`${editor} .cm-content[contenteditable=true]`)
  await content.click()
  await content.press('ControlOrMeta+Home')
  await loom.page.keyboard.type(text)
  const save = loom.page.locator('.work-view').getByTitle(/^Save/)
  await save.waitFor()
  await loom.page.keyboard.press('ControlOrMeta+s')
  await save.waitFor({ state: 'detached' })
}

describe('Loom', () => {
  it('opens on an empty database, logged out', async () => {
    await loom.page.getByRole('button', { name: 'Continue anyway' }).click()
    await heading('Set up Loom').waitFor()
    await loom.page.locator('.home-step').getByRole('button', { name: 'Link a folder of repos' }).waitFor()
    // No scrum plugin here: Home says nothing about a standup.
    expect(await loom.page.locator('.standup').count()).toBe(0)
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
    await heading('1 failed').waitFor()
    expect(await loom.page.locator('.home-start').count()).toBe(0)
    // GitHub isn't set up here: one offer, until you say not now.
    const offer = loom.page.locator('.home-offer', { hasText: 'pull requests' })
    await offer.getByRole('button', { name: 'Not now: GitHub' }).click()
    await expect.poll(() => offer.count()).toBe(0)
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
    await nav('New chat').click()
    await loom.page.getByLabel('Message', { exact: true }).waitFor()
    await sidebar().getByTitle('Add a repo').click()
    await loom.page.locator('.location-picker').waitFor()
    await nav('Home').click()
    await nav('New job').click()
    await heading('New job').waitFor()
  })

  it('edits and saves a diff and a file', async () => {
    await openJob('Add a subtract helper')
    const work = loom.page.getByRole('region', { name: 'Work' })
    // The first change shows by itself.
    await work.locator('.work-row.on', { hasText: 'index.ts' }).waitFor()
    await typeAndSave('.diff-editor', '// from the diff\n')
    expect(readRepo('index.ts')).toMatch(/^\/\/ from the diff\nexport const add/)
    await work.getByRole('tab', { name: 'Files' }).click()
    await work.locator('.work-row', { hasText: 'README.md' }).click()
    await typeAndSave('.code-editor', 'From the editor\n')
    expect(readRepo('README.md')).toBe('From the editor\n# Demo\n')
  })

  it('goes through the changes with the keyboard, and forgets a tick once the file changes', async () => {
    const work = loom.page.getByRole('region', { name: 'Work' })
    await work.getByRole('tab', { name: 'Changes' }).click()
    const shown = (name: string) => work.locator('.work-row.on', { hasText: name }).waitFor()
    await shown('index.ts')
    await loom.page.keyboard.press('Alt+F7')
    await work.getByText('1 of 2 viewed').waitFor()
    await shown('README.md')
    await loom.page.keyboard.press('Alt+F7')
    await work.getByText('All viewed').waitFor()
    await loom.page.keyboard.press('Alt+Shift+F6')
    await shown('index.ts')
    await typeAndSave('.diff-editor', '// once more\n')
    await work.getByText('1 of 2 viewed').waitFor()
  })

  it('finds a file from the filter, and resizes the pane from the keyboard', async () => {
    const work = loom.page.getByRole('region', { name: 'Work' })
    await work.getByRole('tab', { name: 'Files' }).click()
    await loom.page.keyboard.type('read')
    await work.getByRole('option', { name: /README/ }).waitFor()
    await loom.page.keyboard.press('Enter')
    await work.locator('.code-editor', { hasText: '# Demo' }).waitFor()
    const width = async () => (await work.boundingBox())!.width
    const before = await width()
    await work.getByRole('separator').focus()
    await loom.page.keyboard.press('ArrowLeft')
    await expect.poll(width).toBeGreaterThan(before)
    await loom.page.keyboard.press('Enter')
    await expect.poll(width).toBe(before)
  })

  it('starts a chat, streams the reply and asks before an edit', async () => {
    await newChat()
    await send('hello there')
    await loom.page.getByText('You said: hello there').waitFor()
    await status(/done/i)
    await send('please edit the file')
    const card = loom.page.getByRole('alertdialog', { name: 'Edit index.ts?' })
    await card.locator('.diff-line.removed', { hasText: 'a' }).waitFor()
    await card.locator('.diff-line.added', { hasText: 'b' }).waitFor()
    // It shows once: the call waiting for it has no row of its own.
    expect(await loom.page.locator('.tool').count()).toBe(0)
    // Typing never answers; Up from the empty box, then the card's own keys do.
    const box = loom.page.getByLabel('Message', { exact: true })
    await box.press('ControlOrMeta+Enter')
    await box.press('ArrowUp')
    await expect.poll(() => card.evaluate((element) => element === document.activeElement)).toBe(true)
    await loom.page.keyboard.press('Enter')
    expect(await card.count()).toBe(1)
    await loom.page.keyboard.press('ControlOrMeta+Enter')
    await expect.poll(() => box.evaluate((element) => element === document.activeElement)).toBe(true)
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
    await loom.page.locator('.status-line').getByRole('button', { name: 'Stop' }).click()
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
