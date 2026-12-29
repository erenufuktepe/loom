import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { describe, expect, it } from 'vitest'
import { INVOKE_CHANNELS } from '@shared/ipc'
import { registerHandlers, type Handlers } from '../../../src/main/ipc/registerHandlers'
import { LoomServices } from '../../../src/main/LoomServices'
import { FakeHost, FakeJiraAuth, FakeToolCaller, fakeQuery, memoryDatabase } from '../../fixtures'
import { machine, machinesFor } from '../../fixtures/services'
import { machineTools } from '../../../src/main/machines/MachineRegistry'

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function register(ready: Promise<Handlers>, trusted = true, programs?: Promise<void>) {
  const listeners = new Map<string, Listener>()
  const ipcMain = { handle: (channel, listener) => void listeners.set(channel, listener) } satisfies Pick<IpcMain, 'handle'>
  registerHandlers(ipcMain, ready, () => trusted, programs)
  return { listeners, call: (channel: string, ...args: unknown[]) => listeners.get(channel)!({} as IpcMainInvokeEvent, ...args) }
}

describe('registerHandlers', () => {
  it('answers calls made before the handlers are ready, with their arguments', async () => {
    let finish: (handlers: Handlers) => void = () => {}
    const { call } = register(new Promise((resolve) => (finish = resolve)))
    const answer = call('jobs.rename', 'j1', 'New name')
    finish({ 'jobs.rename': (...args: string[]) => Promise.resolve(args) } as unknown as Handlers)
    await expect(answer).resolves.toEqual(['j1', 'New name'])
  })

  it('holds calls that may run a program until PATH is known, but not the stored lists', async () => {
    const asked: string[] = []
    const answer = (name: string) => () => Promise.resolve(asked.push(name))
    const handlers = { 'jobs.list': answer('list'), 'jobs.send': answer('send') } as unknown as Handlers
    let known: () => void = () => {}
    const { call } = register(Promise.resolve(handlers), true, new Promise((resolve) => (known = resolve)))
    const sent = call('jobs.send')
    await call('jobs.list')
    expect(asked).toEqual(['list'])
    known()
    await sent
    expect(asked).toEqual(['list', 'send'])
  })

  it('refuses other frames, and fails when the services cannot start', async () => {
    const handlers = { 'jobs.list': () => Promise.resolve([]) } as unknown as Handlers
    await expect(register(Promise.resolve(handlers), false).call('jobs.list')).rejects.toThrow('Not allowed')
    await expect(register(Promise.reject(new Error('no database'))).call('jobs.list')).rejects.toThrow('no database')
  })

  it('has a channel for every handler', () => {
    const database = memoryDatabase()
    const services = new LoomServices({
      database,
      queryFn: fakeQuery().queryFn,
      host: new FakeHost(),
      atlassian: { mcp: new FakeToolCaller(), auth: new FakeJiraAuth() },
      ...machinesFor(database, machineTools(machine, '/worktrees')),
    })
    expect(Object.keys(services.handlers()).sort()).toEqual([...INVOKE_CHANNELS].sort())
    services.shutdown()
  })
})
