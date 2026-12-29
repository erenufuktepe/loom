import type { Duplex, Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'
import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2'

/** One command running on the remote side. */
export interface SshExec {
  stdout: Readable
  stderr: Readable
  stdin: Writable
  exit: Promise<{ code: number | null; signal: string | null }>
  /** Sends a signal (`TERM`, no `SIG` prefix) to the remote process; servers may ignore it. */
  signal(name: string): void
  close(): void
}

export interface SftpAttrs {
  size: number
  /** Seconds since the epoch, as SFTP reports it. */
  mtime: number
  isDirectory(): boolean
  isFile?(): boolean
}

export interface SftpDirEntry {
  filename: string
  attrs: { isDirectory(): boolean; isFile(): boolean }
}

/** The SFTP calls Loom uses, promisified. Errors carry the SFTP status in `code` (2 = no such file). */
export interface SftpLike {
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: string | Buffer): Promise<void>
  stat(path: string): Promise<SftpAttrs>
  readdir(path: string): Promise<SftpDirEntry[]>
  realpath(path: string): Promise<string>
}

/** The seam tests fake: an SSH connection with exec, SFTP and a close notification. */
export interface SshSession {
  exec(command: string): Promise<SshExec>
  sftp(): Promise<SftpLike>
  close(): void
  onClose(listener: () => void): void
}

/**
 * The tunnel (`coder ssh --stdio`) is already authenticated by Coder, so the SSH server inside it takes no
 * credentials. Change here if a real workspace turns out to want something else.
 */
const SSH_AUTH: ['none'] = ['none']

type Callbacked<A extends unknown[], R> = (...args: [...A, (error: Error | null | undefined, result: R) => void]) => void

function adaptSftp(wrapper: SFTPWrapper): SftpLike {
  return {
    readFile: (path) => promisify(wrapper.readFile.bind(wrapper) as Callbacked<[string], Buffer>)(path),
    writeFile: (path, data) => promisify(wrapper.writeFile.bind(wrapper) as Callbacked<[string, string | Buffer], void>)(path, data),
    stat: (path) => promisify(wrapper.stat.bind(wrapper))(path),
    readdir: (path) => promisify(wrapper.readdir.bind(wrapper) as Callbacked<[string], SftpDirEntry[]>)(path),
    realpath: (path) => promisify(wrapper.realpath.bind(wrapper))(path),
  }
}

/**
 * Opens one channel on demand and hands the same one to every caller. A channel that failed to open or has
 * closed is dropped, so the next call opens a new one. `open` calls `onClosed` when its channel closes.
 */
export function reuseChannel<T>(open: (onClosed: () => void) => Promise<T>): () => Promise<T> {
  let current: Promise<T> | null = null
  return () => {
    if (current) return current
    const opening = open(() => {
      if (current === opening) current = null
    })
    current = opening
    opening.catch(() => {
      if (current === opening) current = null
    })
    return opening
  }
}

/** SSH over the stdio of `coder ssh --stdio`, whose server is Coder's own: its key says nothing. */
export function coderTunnel(sock: Duplex): ConnectConfig {
  return { sock, username: 'coder', authHandler: SSH_AUTH, hostVerifier: () => true, keepaliveInterval: 15000 }
}

/** Connects an ssh2 `Client`, resolving once it is signed in. */
export function connectSsh(config: ConnectConfig): Promise<SshSession> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    const closeListeners: (() => void)[] = []
    let ready = false
    client.on('close', () => {
      // Closed before it was signed in, without an error of its own.
      reject(new Error('The connection was closed.'))
      closeListeners.forEach((listener) => listener())
    })
    client.on('error', (error) => {
      // An agent that isn't running is only one way to sign in; the next one is tried.
      if (!ready && error.level !== 'agent') reject(error)
    })
    client.on('ready', () => {
      ready = true
      const sftp = reuseChannel(
        (onClosed) =>
          new Promise<SftpLike>((resolveSftp, rejectSftp) => {
            client.sftp((error, wrapper) => {
              if (error) return rejectSftp(error)
              wrapper.on('close', onClosed)
              // Without a listener a garbled SFTP reply ends the whole connection, jobs and all, not just this channel.
              wrapper.on('error', () => {})
              resolveSftp(adaptSftp(wrapper))
            })
          }),
      )
      resolve({
        exec: (command) =>
          new Promise((resolveExec, rejectExec) => {
            client.exec(command, (error, stream) => {
              if (error) return rejectExec(error)
              const exit = new Promise<{ code: number | null; signal: string | null }>((done) => {
                stream.on('close', (code: number | null | undefined, signal: string | null | undefined) =>
                  done({ code: code ?? null, signal: signal ?? null }),
                )
              })
              resolveExec({
                stdout: stream,
                stderr: stream.stderr,
                stdin: stream,
                exit,
                signal: (name) => stream.signal(name),
                close: () => stream.close(),
              })
            })
          }),
        sftp,
        close: () => client.end(),
        onClose: (listener) => {
          closeListeners.push(listener)
        },
      })
    })
    client.connect(config)
  })
}
