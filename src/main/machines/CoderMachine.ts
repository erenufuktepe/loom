import path from 'node:path'
import type { Host } from '../../shared/models'
import { CommandError } from '../platform/runCommand'
import type { DirEntry, FileInfo, Machine } from './Machine'
import { shellQuote } from './shellQuote'
import type { SshSession } from './SshSession'

const SFTP_NO_SUCH_FILE = 2

function collect(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    stream.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)))
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    stream.on('error', reject)
  })
}

/** A Coder workspace reached over one SSH connection: commands through exec, files through SFTP. */
export class CoderMachine implements Machine {
  readonly path = path.posix
  private home: Promise<string> | null = null

  constructor(
    private readonly host: Host,
    private readonly session: SshSession,
  ) {}

  get hostId(): string {
    return this.host.id
  }

  async exec(command: string, args: string[], cwd?: string): Promise<string> {
    const line = shellQuote([command, ...args])
    const running = await this.session.exec(cwd === undefined ? line : `cd ${shellQuote([cwd])} && ${line}`)
    running.stdin.end()
    const [stdout, stderr, exit] = await Promise.all([collect(running.stdout), collect(running.stderr), running.exit])
    if (exit.code === 0) return stdout
    const message = stderr.trim() || (exit.signal ? `${command} was killed by ${exit.signal}` : `${command} failed`)
    throw new CommandError(message, exit.code)
  }

  async readFile(file: string): Promise<Buffer> {
    return (await this.session.sftp()).readFile(file)
  }

  async writeFile(file: string, text: string): Promise<void> {
    const sftp = await this.session.sftp()
    await sftp.writeFile(file, text)
    // The caller's next stat sees the remote mtime; confirm the file is there rather than guessing a time.
    await sftp.stat(file)
  }

  async stat(file: string): Promise<FileInfo | null> {
    const sftp = await this.session.sftp()
    try {
      const info = await sftp.stat(file)
      return { size: info.size, mtimeMs: info.mtime * 1000, isDirectory: info.isDirectory() }
    } catch (error) {
      if ((error as { code?: unknown }).code === SFTP_NO_SUCH_FILE) return null
      throw error
    }
  }

  async readdir(dir: string): Promise<DirEntry[]> {
    const entries = await (await this.session.sftp()).readdir(dir)
    return entries.map((entry) => ({
      name: entry.filename,
      kind: entry.attrs.isDirectory() ? 'dir' : entry.attrs.isFile() ? 'file' : 'other',
    }))
  }

  homeDir(): Promise<string> {
    this.home ??= this.session.sftp().then((sftp) => sftp.realpath('.'))
    this.home.catch(() => {
      this.home = null
    })
    return this.home
  }
}
