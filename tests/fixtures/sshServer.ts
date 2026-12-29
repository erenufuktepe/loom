import { Server, utils, type AuthContext, type SFTPWrapper } from 'ssh2'
import type { AddressInfo } from 'node:net'

export interface TestServerOptions {
  /** Which sign-ins it takes; one it refuses is answered with `methods`. */
  accepts: (attempt: AuthContext) => boolean
  methods?: AuthContext['method'][]
  /** What `uname -s` says. */
  system?: string
  /** False: the home folder SFTP names isn't one the shell sees. */
  sameFolders?: boolean
  /** Every folder there is, by its full path. */
  folders?: string[]
}

export interface TestServer {
  port: number
  /** The public host key, as known_hosts lists it. */
  hostKey: { type: string; key: string }
  attempts: string[]
  close(): void
}

/** A made-up SSH server on this computer, with a key of its own and one home folder, `/home/ada`. */
export async function sshServer(options: TestServerOptions): Promise<TestServer> {
  const keys = utils.generateKeyPairSync('ed25519')
  const [type, key] = keys.public.split(' ')
  const attempts: string[] = []
  const folders = options.folders ?? []
  const clients = new Set<{ end(): unknown }>()
  const server = new Server({ hostKeys: [keys.private] }, (client) => {
    clients.add(client)
    client.on('error', () => {})
    client.on('close', () => clients.delete(client))
    client.on('authentication', (attempt) => {
      attempts.push(attempt.method === 'password' ? `password ${attempt.password}` : attempt.method)
      if (options.accepts(attempt)) attempt.accept()
      else attempt.reject(options.methods ?? ['publickey', 'password'])
    })
    client.on('session', (accept) => {
      const session = accept()
      session.on('exec', (acceptExec, _reject, { command }) => {
        const channel = acceptExec()
        if (command.includes('uname')) channel.write(`${options.system ?? 'Linux'}\n`)
        const path = /'([^']+)'$/.exec(command)?.[1] ?? command.split(' ').at(-1)!
        if (command.includes('stat')) {
          if (folders.includes(path)) channel.write('0 1.0 directory\n')
          else channel.stderr.write(`stat: cannot stat '${path}': No such file or directory\n`)
          channel.exit(folders.includes(path) ? 0 : 1)
        } else channel.exit(command.includes('test') && options.sameFolders === false ? 1 : 0)
        channel.end()
      })
      session.on('sftp', (acceptSftp) => {
        serveFolders(acceptSftp(), folders)
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    hostKey: { type: type!, key: key! },
    attempts,
    close: () => {
      for (const client of clients) client.end()
      server.close()
    },
  }
}

const NO_SUCH_FILE = 2
const END_OF_LIST = 1

/** SFTP that knows only folders: enough to look around and to find repos. */
function serveFolders(sftp: SFTPWrapper, folders: string[]): void {
  const attrs = { mode: 0o040755, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 }
  const entry = (filename: string) => ({ filename, longname: filename, attrs })
  let listing: string[] | null = null
  sftp.on('REALPATH', (id) => sftp.name(id, [entry('/home/ada')]))
  sftp.on('OPENDIR', (id, path) => {
    if (!folders.includes(path)) return sftp.status(id, NO_SUCH_FILE)
    listing = folders.filter((folder) => folder.slice(0, folder.lastIndexOf('/')) === path)
    sftp.handle(id, Buffer.from('list'))
  })
  sftp.on('READDIR', (id) => {
    if (!listing || listing.length === 0) return sftp.status(id, END_OF_LIST)
    sftp.name(id, listing.map((folder) => entry(folder.slice(folder.lastIndexOf('/') + 1))))
    listing = null
  })
  sftp.on('CLOSE', (id) => sftp.status(id, 0))
}
