import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sshServer, type TestServer } from '../fixtures/sshServer'
import { actions, testApp, turn } from './harness'

const HOME = '/home/ada'
const repo = (path: string) => [path, `${path}/.git`]

let server: TestServer
beforeAll(async () => {
  server = await sshServer({
    accepts: (attempt) => attempt.method === 'password' && attempt.password === 'right',
    folders: [HOME, `${HOME}/repos`, ...repo(`${HOME}/repos/alpha`), ...repo(`${HOME}/repos/beta`), `${HOME}/lab`, ...repo(`${HOME}/lab/gamma`)],
  })
})
afterAll(() => server.close())

const loom = testApp('servers', async (app) => {
  app.seed([{ title: 'Add a subtract helper', items: turn(1) }])
  // Not your SSH config, keys or known_hosts.
  const home = join(app.folder, 'home')
  mkdirSync(home)
  await app.start({ HOME: home, USERPROFILE: home, SSH_AUTH_SOCK: join(home, 'no-agent') })
})
const { nav, heading } = actions(loom)
const button = (name: string | RegExp) => loom.page.getByRole('button', { name })
const folder = (name: string) => loom.page.locator('.folder-list').getByRole('button', { name, exact: true })
const machine = () => loom.page.getByRole('region', { name: 'lab box' })

describe('Your own servers', () => {
  it('connects after you trust its key and give a password', async () => {
    await nav('Repos').click()
    await button('Add a workspace').first().click()
    await heading('Add a workspace').waitFor()
    await button('Add a server…').click()
    await loom.page.getByLabel('Server', { exact: true }).fill(`ada@127.0.0.1:${server.port}`)
    await loom.page.getByLabel('Name in Loom').fill('lab box')
    await button('Connect').click()
    await loom.page.getByText(/SHA256:/).waitFor()
    expect(server.attempts).toEqual([])
    await button('Trust and connect').click()
    await loom.page.getByLabel('Password for ada').fill('right')
    await button('Connect').click()
    await folder('repos').click()
    await folder('alpha').waitFor()
    await button('Use this folder').click()
  })

  it('holds several workspaces on one machine', async () => {
    await nav('Repos').click()
    await machine().getByRole('heading', { name: 'repos' }).waitFor()
    await machine().getByRole('button', { name: 'More for lab box' }).click()
    await loom.page.getByRole('menuitem', { name: 'Add a workspace here' }).click()
    await folder('lab').click()
    await folder('gamma').waitFor()
    await button('Use this folder').click()
    await nav('Repos').click()
    await machine().getByText('connected · 2 workspaces · 3 repos').waitFor()
    for (const name of ['alpha', 'beta', 'gamma']) await machine().getByRole('button', { name, exact: true }).waitFor()
  })

  it('groups the sidebar by workspace, and folds one', async () => {
    const lab = loom.page.locator('.app-workspace', { hasText: 'lablab box' })
    const gamma = loom.page.locator('.app-repo', { hasText: 'gamma' })
    await gamma.waitFor()
    await lab.click()
    await expect.poll(() => gamma.count()).toBe(0)
    await lab.click()
    await gamma.waitFor()
  })

  it('changes and removes a server', async () => {
    const pick = async (item: string) => {
      await machine().getByRole('button', { name: 'More for lab box' }).click()
      await loom.page.getByRole('menuitem', { name: item }).click()
    }
    await pick('Change server…')
    await button('Cancel').click()
    await pick('Remove machine')
    await loom.page.getByRole('menuitem', { name: 'Click again to remove' }).click()
    await machine().getByRole('alert').waitFor()
    for (const name of ['repos', 'lab']) {
      await machine().getByRole('button', { name: `More for ${name}`, exact: true }).click()
      await loom.page.getByRole('menuitem', { name: 'Remove workspace' }).click()
      await loom.page.getByRole('menuitem', { name: 'Click again to remove' }).click()
      await expect.poll(() => machine().getByRole('heading', { name, level: 3 }).count()).toBe(0)
    }
    await pick('Remove machine')
    await loom.page.getByRole('menuitem', { name: 'Click again to remove' }).click()
    await expect.poll(() => machine().count()).toBe(0)
  })
})
