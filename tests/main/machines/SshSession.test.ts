import { once } from 'node:events'
import { connect, type AddressInfo } from 'node:net'
import { Server, utils, type Connection } from 'ssh2'
import { describe, expect, it, vi } from 'vitest'
import { coderTunnel, connectSsh, reuseChannel } from '../../../src/main/machines/SshSession'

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

describe('connectSsh', () => {
  /** An SSH server in this process; `onSftp` answers what the client asks of its SFTP channel. */
  async function serve(onSftp: (raw: { write(data: Buffer): void }) => void) {
    const { private: key } = utils.generateKeyPairSync('ed25519')
    const server = new Server({ hostKeys: [key] }, (client: Connection) => {
      client.on('error', () => {})
      client.on('authentication', (auth) => auth.accept())
      client.on('session', (accept) => {
        accept().on('subsystem', (acceptSubsystem) => onSftp(acceptSubsystem() as unknown as { write(data: Buffer): void }))
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
    const session = await connectSsh(coderTunnel(socket))
    return { session, stop: () => (session.close(), socket.destroy(), server.close()) }
  }

  it('fails the waiting call, not the connection, when the SFTP server sends something garbled', async () => {
    const version = Buffer.from([0, 0, 0, 5, 2, 0, 0, 0, 3])
    const garbled = Buffer.from([0, 0, 0, 5, 250, 0, 0, 0, 0])
    const { session, stop } = await serve((channel) => {
      channel.write(version)
      setTimeout(() => channel.write(garbled), 100)
    })
    try {
      const closed = vi.fn()
      session.onClose(closed)
      const sftp = await session.sftp()
      await expect(sftp.readFile('/a')).rejects.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(closed).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })
})
