import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { actions, testApp } from './harness'

const loom = testApp('files', (app) => {
  app.seed([])
  return app.start()
})
const { nav, sidebar, heading, activeTab } = actions(loom)

const onDisk = () => readFileSync(join(loom.repo, 'README.md'), 'utf8')
const file = (name: string) => loom.page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name })
const editor = () => loom.page.locator('.cm-content')
const save = () => loom.page.getByRole('button', { name: 'Save', exact: true })
const typeAtEnd = async (text: string) => {
  await editor().click()
  await loom.page.keyboard.press('ControlOrMeta+End')
  await loom.page.keyboard.type(text)
}

describe("a repo's files", () => {
  it('opens from Repos, with the branch and the changed files marked', async () => {
    await nav('Repos').click()
    await loom.page.locator('.repos-row', { hasText: 'demo-app' }).getByRole('button', { name: 'Files' }).click()
    await heading('demo-app files').waitFor()
    await loom.page.locator('.files-branch', { hasText: 'main' }).waitFor()
    await file('index.ts').getByRole('img', { name: 'Edited' }).waitFor()
    await loom.screenshot('list')
  })

  it('edits a file and saves it by hand', async () => {
    await file('README.md').click()
    await typeAtEnd('By hand')
    await expect.poll(() => activeTab().getAttribute('class')).toContain('dirty')
    expect(onDisk()).toBe('# Demo\n')
    await loom.screenshot('edited')
    await save().click()
    await expect.poll(onDisk).toBe('# Demo\nBy hand')
    await expect.poll(() => save().count()).toBe(0)
    await file('README.md').getByRole('img', { name: 'Edited' }).waitFor()
  })

  it("doesn't overwrite a file that changed on disk", async () => {
    await typeAtEnd('!')
    writeFileSync(join(loom.repo, 'README.md'), 'Changed elsewhere\n')
    await loom.page.keyboard.press('ControlOrMeta+s')
    await loom.page.getByRole('alert').getByText('Not saved').waitFor()
    expect(onDisk()).toBe('Changed elsewhere\n')
    await loom.page.getByRole('button', { name: 'Load the new version' }).click()
    await expect.poll(() => editor().textContent()).toContain('Changed elsewhere')
  })

  it('opens from the sidebar and the command palette', async () => {
    await loom.page.keyboard.press('ControlOrMeta+w')
    await sidebar().getByRole('button', { name: 'Browse files in demo-app' }).click({ force: true })
    await heading('demo-app files').waitFor()
    await loom.page.keyboard.press('ControlOrMeta+w')
    await loom.page.keyboard.press('ControlOrMeta+p')
    await loom.page.keyboard.type('browse files')
    await loom.page.getByRole('option', { name: 'Browse files in demo-app', selected: true }).waitFor()
    await loom.page.keyboard.press('Enter')
    await heading('demo-app files').waitFor()
  })
})
