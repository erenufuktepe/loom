import { describe, expect, it } from 'vitest'
import type { JiraCard } from '@shared/models'
import { actions, testApp, turn } from './harness'

const TITLES = ['First job', 'Second job', 'Third job', 'Fourth job', 'Fifth job']
const loom = testApp('watch', (app) => {
  app.seed(TITLES.map((title, at) => ({ title, items: turn(at + 1) })))
  return app.start()
})
const { nav, newChat, send, status } = actions(loom)

const press = (keys: string) => loom.page.keyboard.press(keys)
const tile = (title: string) => loom.page.getByRole('region', { name: title, exact: true })
const tiles = () => loom.page.locator('.watch-tile').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))
const focused = () => loom.page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')

describe('Watch', () => {
  it('swaps, removes and adds jobs from the keyboard', async () => {
    await nav('Watch').click()
    await expect.poll(tiles).toEqual(TITLES.slice(0, 4))
    await tile('Second job').getByRole('button', { name: 'Second job', exact: true }).focus()
    await press('Enter')
    await loom.page.getByRole('menuitem', { name: /Fifth job/ }).waitFor()
    await press('Enter')
    await expect.poll(tiles).toEqual(['First job', 'Fifth job', 'Third job', 'Fourth job'])
    await loom.page.getByRole('button', { name: 'Stop watching First job' }).click()
    await expect.poll(tiles).toEqual(['Fifth job', 'Third job', 'Fourth job'])
    await loom.page.getByRole('button', { name: 'Add a job' }).focus()
    await press('Enter')
    await loom.page.getByRole('menuitem', { name: /First job/ }).waitFor()
    await press('ArrowDown')
    await press('Enter')
    await expect.poll(tiles).toEqual(['Fifth job', 'Third job', 'Fourth job', 'Second job'])
    await loom.page.getByRole('button', { name: 'Pick for me' }).click()
    await expect.poll(async () => (await tiles()).sort()).toEqual([...TITLES.slice(0, 4)].sort())
  })

  it('shows what a job asks for and answers it', async () => {
    const title = 'edit it from Watch'
    await newChat()
    await send(title)
    await status('Waiting for your approval')
    await nav('Watch').click()
    const ask = tile(title).getByRole('group', { name: 'Edit index.ts?' })
    await ask.locator('figcaption', { hasText: 'index.ts' }).waitFor()
    await ask.getByRole('button', { name: 'Allow', exact: true }).click()
    await tile(title).getByText('Done', { exact: true }).or(tile(title).getByText('done', { exact: true })).waitFor()
    expect(await ask.count()).toBe(0)
  })
})

describe('Board', () => {
  const card = (key: string, status: string, stage: JiraCard['stage']): JiraCard => ({
    ...{ key, status, stage, projectKey: 'DEMO', summary: `Card ${key}`, type: 'Story', priority: 'High', updated: null },
    ...{ url: `https://example.atlassian.net/browse/${key}`, suggestedProjectId: null },
  })
  const column = (name: string) => loom.page.getByRole('region', { name: new RegExp(`^${name}, `) })
  const move = async (key: string, to: string) => {
    await loom.page.getByRole('button', { name: `Actions for ${key}` }).focus()
    await press('Enter')
    await loom.page.getByRole('menuitem', { name: to, exact: true }).focus()
    await press('Enter')
  }

  it('moves a card from its menu, keeps the column it left, and says why Jira refused', async () => {
    const cards = [card('DEMO-1', 'Blocked', 'in-progress'), card('DEMO-2', 'In Progress', 'in-progress'), card('DEMO-3', 'Done', 'done')]
    await loom.connectJira(cards, 'Done')
    await nav('Board').click()
    await move('DEMO-1', 'In Progress')
    await column('In Progress').getByText('Card DEMO-1').waitFor()
    await loom.page.getByRole('region', { name: 'Blocked, 0 cards' }).waitFor()
    await move('DEMO-1', 'Done')
    await column('In Progress').getByRole('alert').getByText("There's no step to Done for DEMO-1.").waitFor()
    await expect.poll(focused).toBe('Actions for DEMO-1')
  })
})
