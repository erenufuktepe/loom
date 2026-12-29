import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { actions, testApp, turn } from './harness'

const loom = testApp('jobs', (app) => {
  app.seed([{ title: 'Subtract helper', items: turn(1) }])
  return app.start()
})
const { sidebar, nav, jobRow, openJob, newChat, send, status } = actions(loom)

const button = (name: string) => loom.page.getByRole('button', { name, exact: true })
const item = (name: string) => loom.page.getByRole('menuitem', { name, exact: true })
const said = (text: string) => loom.page.locator('.msg.assistant', { hasText: text })
const unread = (title: string) => jobRow(title).getByRole('img', { name: 'Not opened yet' })

describe('jobs', () => {
  it('sends a failed message again', async () => {
    await newChat()
    await send('fail once, please')
    await status('Failed')
    await loom.page.getByText('The made-up network is down').waitFor()
    await button('Retry').click()
    await said('You said: fail once, please').waitFor()
    await status('Done')
    expect(await loom.page.locator('.msg.user').allTextContents()).toEqual(['fail once, please', 'fail once, please'])
    expect(await button('Retry').count()).toBe(0)
  })

  it('answers a new message after Stop', async () => {
    await send('keep working')
    await said('Still going…').waitFor()
    await loom.page.locator('.status-line').getByRole('button', { name: 'Stop' }).click()
    await status('Stopped')
    await send('something else')
    await said('You said: something else').waitFor()
    await status('Done')
  })

  it('marks a job that ended out of sight until you open it, over restarts too', async () => {
    const title = 'edit it out of sight'
    await newChat()
    await send(title)
    await status('Waiting for your approval')
    await nav('Home').click()
    const ask = loom.page.getByRole('alertdialog', { name: `${title}: Edit index.ts?` })
    await ask.getByRole('button', { name: 'Allow', exact: true }).click()
    await unread(title).waitFor()
    await loom.stop()
    await loom.start()
    await unread(title).waitFor()
    expect(await unread('Subtract helper').count()).toBe(0)
    await openJob(title)
    await expect.poll(() => unread(title).count()).toBe(0)
    await loom.stop()
    await loom.start()
    await jobRow(title).waitFor()
    expect(await unread(title).count()).toBe(0)
  })

  it('saves a conversation as Markdown', async () => {
    await openJob('Subtract helper')
    const savePath = join(loom.folder, 'saved.md')
    await loom.answerDialogs({ savePath })
    await button('More for this job').click()
    await item('Save conversation…').click()
    await expect.poll(() => existsSync(savePath) && readFileSync(savePath, 'utf8')).toContain('const x = add(1, 1)')
    const saved = readFileSync(savePath, 'utf8')
    expect(saved).toMatch(/^# Subtract helper\n\ndemo-app · /)
    expect(saved).toContain('## You\n\nQuestion 1: how does add work?\n\n## Claude\n\n- Read: `index.ts`\n\n## Answer 1')
    expect((await loom.dialogs()).offeredName).toBe('Subtract helper.md')
  })

  it('runs a job on its own branch and deletes its worktree with it', async () => {
    const title = 'write notes about the repo'
    const branch = 'write-notes-about-the-repo'
    const worktree = join(loom.userData, 'worktrees', 'demo-app', branch)
    await nav('Home').click()
    await nav('New job').click()
    await loom.page.getByLabel('What should Claude do?').fill(title)
    await loom.page.getByLabel('Work on a separate branch').check()
    expect(await loom.page.getByLabel('Branch name').inputValue()).toBe(branch)
    await loom.page.locator('.new-job-start').click()
    await said(`You said: ${title}`).waitFor()
    await status('Done')
    const shown = loom.page.locator('.workspace-meta').getByText(branch, { exact: true })
    expect(await shown.getAttribute('title')).toContain(`from ${loom.git('rev-parse', 'HEAD').slice(0, 7)}`)
    expect(existsSync(join(worktree, 'NOTES.md'))).toBe(true)
    expect(existsSync(join(loom.repo, 'NOTES.md'))).toBe(false)
    // Only its own change: the edit waiting in your checkout isn't in the worktree.
    const changes = loom.page.getByRole('region', { name: 'Work' }).locator('.work-row')
    await expect.poll(() => changes.allTextContents()).toEqual([expect.stringContaining('NOTES.md')])

    const remove = async () => {
      await button('More for this job').click()
      await item('Delete job').click()
      await item('Click again to delete').click()
    }
    await loom.answerDialogs({ yes: false })
    await remove()
    await expect.poll(async () => (await loom.dialogs()).asked).toEqual([`Delete "${title}"?`])
    expect(existsSync(worktree)).toBe(true)
    await loom.answerDialogs({ yes: true })
    await remove()
    await expect.poll(() => jobRow(title).count()).toBe(0)
    expect(existsSync(worktree)).toBe(false)
    expect(loom.git('worktree', 'list').trim().split('\n')).toHaveLength(1)
    expect(loom.git('branch', '--list', branch)).toContain(branch)
  })

  it('asks before quitting while a job works', async () => {
    const title = 'keep working on it'
    await newChat()
    await send(title)
    await said('Still going…').waitFor()
    await loom.answerDialogs({ yes: false })
    const before = (await loom.dialogs()).asked.length
    const asked = async () => (await loom.dialogs()).asked.slice(before)
    const question = '1 job is working. Quit anyway?'
    await loom.askToQuit()
    await expect.poll(asked).toEqual([question])
    // Closing the window quits too, except on macOS.
    if (process.platform !== 'darwin') {
      await loom.askToQuit('close window')
      await expect.poll(asked).toEqual([question, question])
    }
    await status(/Running|Writing|Thinking/)
    await loom.quit()
    await loom.start()
    await openJob(title)
    await status('Stopped')
    expect(await sidebar().getByRole('heading', { name: 'Working' }).count()).toBe(0)
  })
})
