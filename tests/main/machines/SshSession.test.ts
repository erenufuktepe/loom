import { describe, expect, it, vi } from 'vitest'
import { reuseChannel } from '../../../src/main/machines/SshSession'

describe('reuseChannel', () => {
  it('opens once and reuses the open channel', async () => {
    const open = vi.fn(() => Promise.resolve('sftp'))
    const get = reuseChannel(open)
    expect(await Promise.all([get(), get()])).toEqual(['sftp', 'sftp'])
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens a new channel after one failed to open', async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error('channel open failure')).mockResolvedValue('sftp')
    const get = reuseChannel(open)
    await expect(get()).rejects.toThrow('channel open failure')
    expect(await get()).toBe('sftp')
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('opens a new channel after the open one closed', async () => {
    const closers: (() => void)[] = []
    let n = 0
    const get = reuseChannel((onClosed) => {
      closers.push(onClosed)
      return Promise.resolve(`sftp${++n}`)
    })
    expect(await get()).toBe('sftp1')
    closers[0]!()
    expect(await get()).toBe('sftp2')
    closers[0]!()
    expect(await get()).toBe('sftp2')
  })
})
