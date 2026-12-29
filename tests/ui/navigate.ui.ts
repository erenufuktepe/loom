import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '@shared/models'
import { actions, testApp, turn } from './harness'

const STEPS = 'Many steps'
const LONG = 'Long conversation'
const SHORT = 'Subtract helper'

const loom = testApp('navigate', (app) => {
  app.seed([
    { title: SHORT, items: turn(1) },
    { title: LONG, items: Array.from({ length: 200 }, (_, i) => turn(i + 1)).flat() },
    {
      title: STEPS,
      items: [
        { kind: 'user', text: 'Look around' },
        ...['one.ts', 'two.ts', 'three.ts'].flatMap((name): TranscriptItem[] => [
          { kind: 'tool-use', id: name, name: 'Read', input: { file_path: name } },
          { kind: 'tool-result', toolUseId: name, text: 'text', isError: false },
        ]),
        { kind: 'tool-use', id: 'test', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } },
        { kind: 'tool-result', toolUseId: 'test', text: '1 failed', isError: true },
        { kind: 'assistant', text: 'A test fails.' },
      ],
    },
  ])
  return app.start()
})
const { nav, heading, messageBox, jobRow, activeTab, openJob, newChat } = actions(loom)

const press = (keys: string) => loom.page.keyboard.press(keys)
const palette = () => loom.page.getByRole('dialog', { name: 'Command palette' })
const findBar = () => loom.page.getByRole('search', { name: 'Find in conversation' })
const findBox = () => findBar().getByRole('textbox')
const matchCount = (text: string) => expect.poll(() => findBar().getByRole('status').textContent()).toBe(text)
const tabShown = (name: string) => expect.poll(() => activeTab().textContent()).toContain(name)
const hasFocus = (box: ReturnType<typeof messageBox>) => box.evaluate((element) => element === document.activeElement)

/** The highlighted match, and whether it's in view. */
const currentMatch = () =>
  loom.page.evaluate(() => {
    const [range] = CSS.highlights.get('find-current') ?? []
    if (!range) return null
    const live = document.createRange()
    live.setStart(range.startContainer, range.startOffset)
    live.setEnd(range.endContainer, range.endOffset)
    const match = live.getBoundingClientRect()
    const view = document.querySelector('.transcript')!.getBoundingClientRect()
    return { text: live.toString(), inView: match.height > 0 && match.top >= view.top && match.bottom <= view.bottom }
  })

describe('getting around', () => {
  it('goes to a job and a page from the command palette', async () => {
    await loom.page.locator('.home').waitFor()
    await press('ControlOrMeta+p')
    await palette().waitFor()
    await loom.page.keyboard.type('subtract')
    await palette().getByRole('option', { name: SHORT, selected: true }).waitFor()
    await press('Enter')
    await heading(SHORT).waitFor()
    expect(await palette().count()).toBe(0)
    await press('ControlOrMeta+Shift+p')
    await loom.page.keyboard.type('repos')
    await press('Enter')
    await heading('Repos').waitFor()
  })

  it('offers to search the conversations when the palette finds nothing', async () => {
    await press('ControlOrMeta+p')
    await loom.page.keyboard.type('question 37')
    await palette().getByRole('option', { name: 'Search conversations for “question 37”', selected: true }).waitFor()
    await press('Enter')
    await loom.page.locator('.history-row.found').waitFor()
    await loom.page.getByRole('searchbox', { name: 'Search chats' }).fill('')
    await press('ControlOrMeta+w')
  })

  it("opens a repo's chats from its row and menu on Repos", async () => {
    await nav('Repos').click()
    const row = loom.page.locator('.repos-row', { hasText: 'demo-app' })
    await row.getByRole('button', { name: 'More for demo-app' }).click()
    const items = loom.page.getByRole('menuitem')
    await expect.poll(() => hasFocus(items.first())).toBe(true)
    await press('ArrowDown')
    await press('Enter')
    await loom.page.getByRole('heading', { name: 'Started in a terminal or IDE' }).waitFor()
    await loom.page.getByRole('button', { name: 'Close this list' }).click()
    await row.getByRole('button', { name: 'New chat' }).click()
    await loom.page.getByRole('heading', { name: 'New chat in demo-app' }).waitFor()
    await press('ControlOrMeta+w')
    await heading('Repos').waitFor()
  })

  it('gives the focus back when the palette closes', async () => {
    await openJob(SHORT)
    await messageBox().click()
    await press('ControlOrMeta+p')
    await expect.poll(() => hasFocus(palette().getByRole('combobox'))).toBe(true)
    await press('Escape')
    await expect.poll(() => palette().count()).toBe(0)
    await expect.poll(() => hasFocus(messageBox())).toBe(true)
  })

  it('switches and closes tabs from the keyboard', async () => {
    await openJob(LONG)
    // A tab opens after the one showing: the short job, the long one, Repos.
    await press('Control+Tab')
    await tabShown('Repos')
    await press('Control+Tab')
    await tabShown(SHORT)
    await press('Control+Shift+Tab')
    await tabShown('Repos')
    await press('ControlOrMeta+1')
    await tabShown(SHORT)
    await press('ControlOrMeta+2')
    await tabShown(LONG)
    await press('ControlOrMeta+9')
    await tabShown('Repos')
    await press('ControlOrMeta+w')
    await expect.poll(() => loom.page.locator('.tab-strip .tab').count()).toBe(2)
  })

  it('stays open on Ctrl+W at Home', async () => {
    await press('ControlOrMeta+Shift+h')
    await loom.page.locator('.home').waitFor()
    await press('ControlOrMeta+w')
    await press('Control+Tab')
    await activeTab().waitFor()
    expect(await loom.page.locator('.tab-strip .tab').count()).toBe(2)
    expect((await loom.dialogs()).asked).toEqual([])
    expect(await loom.closeKeys()).toEqual(process.platform === 'darwin' ? ['Shift+Cmd+W'] : [])
  })

  it('finds a chat by what was said and opens it there', async () => {
    await press('ControlOrMeta+k')
    await loom.page.getByRole('searchbox', { name: 'Search chats' }).fill('question 37')
    const row = loom.page.locator('.history-row.found')
    await expect.poll(() => row.count()).toBe(1)
    expect(await row.locator('mark').allTextContents()).toEqual(['Question', '37'])
    await row.click()
    await heading(LONG).waitFor()
    await matchCount('1 of 1')
    expect(await findBox().inputValue()).toBe('question 37')
    await expect.poll(currentMatch).toEqual({ text: 'Question 37', inView: true })
  })

  it('finds text in a conversation', async () => {
    await openJob(SHORT)
    expect(await findBar().count()).toBe(0)
    await messageBox().click()
    await press('ControlOrMeta+f')
    await expect.poll(() => hasFocus(findBox())).toBe(true)
    await loom.page.keyboard.type('add')
    // In the question, the reply and its code.
    await matchCount('1 of 3')
    await press('Enter')
    await matchCount('2 of 3')
    await press('Shift+Enter')
    await press('Shift+Enter')
    await matchCount('3 of 3')
    await findBar().getByRole('button', { name: 'Next match' }).click()
    await matchCount('1 of 3')
    await findBox().fill('nowhere to be found')
    await matchCount('No results')
    await findBox().press('Escape')
    await expect.poll(() => findBar().count()).toBe(0)
    await expect.poll(() => hasFocus(messageBox())).toBe(true)
  })

  it('folds finished steps, and opens them for a match', async () => {
    await openJob(STEPS)
    const folded = loom.page.locator('.step-group')
    await folded.getByText('Read 3 files').waitFor()
    const isOpen = () => folded.evaluate((element) => (element as HTMLDetailsElement).open)
    expect(await isOpen()).toBe(false)
    const failure = loom.page.locator('.tool.failed')
    expect(await failure.innerText()).toMatch(/Bash\s*npm test\s*Failed/)
    await failure.locator('summary').click()
    await failure.getByText('1 failed').waitFor()
    await press('ControlOrMeta+f')
    await loom.page.keyboard.type('two.ts')
    await matchCount('1 of 1')
    await expect.poll(currentMatch).toEqual({ text: 'two.ts', inView: true })
    expect(await isOpen()).toBe(true)
    // It closes again once the match is elsewhere.
    await findBox().fill('look around')
    await matchCount('1 of 1')
    expect(await isOpen()).toBe(false)
    await press('Escape')
    await openJob(SHORT)
  })

  it('copies a reply and a code block', async () => {
    // The page may write to the clipboard, but yours stays as it is: what's copied is kept in the page.
    const allowed = await loom.page.evaluate(async () => {
      const copied: string[] = []
      Object.assign(window, { copied })
      navigator.clipboard.writeText = async (text) => void copied.push(text)
      return (await navigator.permissions.query({ name: 'clipboard-write' as PermissionName })).state
    })
    expect(allowed).toBe('granted')
    const reply = loom.page.locator('.msg.assistant', { has: loom.page.getByRole('heading', { name: 'Answer 1' }) })
    await reply.hover()
    await reply.getByRole('button', { name: 'Copy code' }).click()
    await reply.getByRole('button', { name: 'Copy reply' }).click()
    await expect.poll(() => reply.getByRole('button', { name: 'Copied' }).count()).toBeGreaterThan(0)
    const copied = await loom.page.evaluate(() => (window as unknown as { copied: string[] }).copied)
    const [, , , answer] = turn(1)
    expect(copied).toEqual(['const x = add(1, 1)', answer?.kind === 'assistant' && answer.text])
  })

  it('keeps unsent messages while other tabs show', async () => {
    await messageBox().fill('Not sent yet')
    await newChat()
    await messageBox().fill('A new idea')
    await nav('Home').click()
    await nav('New job').click()
    const prompt = loom.page.getByLabel('What should Claude do?')
    await prompt.fill('A longer plan')
    await openJob(LONG)
    expect(await messageBox().inputValue()).toBe('')
    await openJob(SHORT)
    expect(await messageBox().inputValue()).toBe('Not sent yet')
    await loom.page.getByRole('tab', { name: 'New chat' }).click()
    await expect.poll(() => messageBox().inputValue()).toBe('A new idea')
    await loom.page.getByRole('tab', { name: 'New job' }).click()
    await expect.poll(() => prompt.inputValue()).toBe('A longer plan')
    // Nothing was sent.
    expect(await jobRow('A new idea').count()).toBe(0)
  })
})
