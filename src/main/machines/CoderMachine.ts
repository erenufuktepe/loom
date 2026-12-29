import { EventEmitter } from 'node:events'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import type { Host } from '../../shared/models'
import { CommandError, MAX_OUTPUT_BYTES } from '../platform/runCommand'
import type { DirEntry, FileInfo, FileMachine, MachineSpawnOptions, ProcessMachine } from './Machine'
import { shellQuote } from './shellQuote'
import type { SshExec, SshSession } from './SshSession'

const SFTP_NO_SUCH_FILE = 2
const NO_SUCH_FILE = /no such file/i

/** `stat -c '%s %.9Y %F'` output: size, modified time in seconds with nanoseconds, file type. */
function parseStat(output: string): FileInfo | null {
  const match = /^(\d+) (\d+)(?:\.(\d+))? (.+)$/.exec(output.trim())
  if (!match) return null
  const [, size, seconds, fraction = '0', type] = match
  return {
    size: Number(size),
    mtimeMs: Number(seconds) * 1000 + Number(`0.${fraction}`) * 1000,
    isDirectory: type === 'directory',
  }
}

/** Rejects once there is more than `limit` bytes; the rest is read and dropped, so the channel can close. */
function collect(stream: NodeJS.ReadableStream, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let chunks: Buffer[] = []
    let size = 0
    stream.on('data', (chunk: Buffer | string) => {
      const bytes = Buffer.from(chunk)
      size += bytes.length
      if (size <= limit) return void chunks.push(bytes)
      chunks = []
      reject(new CommandError(`The command printed more than ${Math.floor(limit / 1024 / 1024)} MB`, null))
    })
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    stream.on('error', reject)
  })
}

/** `cd <cwd> && env K=V… <command> <args…>`, every part quoted. */
function commandLine(command: string, args: string[], cwd?: string, env: Record<string, string | undefined> = {}): string {
  const vars = Object.entries(env).flatMap(([name, value]) => (value === undefined ? [] : [`${name}=${value}`]))
  const line = (vars.length > 0 ? `env ${shellQuote(vars)} ` : '') + shellQuote([command, ...args])
  return cwd === undefined ? line : `cd ${shellQuote([cwd])} && ${line}`
}

/**
 * A process on the workspace, over one exec channel. The channel opens asynchronously, so the streams are
 * pass-throughs that are joined to it once it is open.
 */
class ChannelProcess extends EventEmitter implements SpawnedProcess {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  private channel: SshExec | null = null

  constructor(opening: Promise<SshExec>) {
    super()
    opening.then(
      (channel) => this.attach(channel),
      (error: unknown) => this.fail(error instanceof Error ? error : new Error(String(error))),
    )
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.killed) return false
    this.killed = true
    if (this.channel) this.closeChannel(this.channel, signal)
    return true
  }

  private attach(channel: SshExec): void {
    this.channel = channel
    // Writes after the channel closed are dropped; the exit tells the SDK what happened.
    channel.stdin.on('error', () => {})
    this.stdin.pipe(channel.stdin)
    channel.stdout.pipe(this.stdout)
    channel.stderr.pipe(this.stderr)
    void channel.exit.then(({ code, signal }) => {
      this.exitCode = code
      this.signalCode = signal as NodeJS.Signals | null
      this.emit('exit', code, signal)
    })
    if (this.killed) this.closeChannel(channel, 'SIGTERM')
  }

  private closeChannel(channel: SshExec, signal: NodeJS.Signals): void {
    channel.signal(signal.replace(/^SIG/, ''))
    channel.close()
  }

  private fail(error: Error): void {
    this.stdout.end()
    this.stderr.end()
    if (this.listenerCount('error') > 0) this.emit('error', error)
  }
}

/** A Coder workspace reached over one SSH connection: commands through exec, files through SFTP. */
export class CoderMachine implements ProcessMachine, FileMachine {
  readonly path = path.posix
  private home: Promise<string> | null = null

  constructor(
    private readonly host: Host,
    private readonly session: SshSession,
    private readonly maxOutput = MAX_OUTPUT_BYTES,
  ) {}

  get hostId(): string {
    return this.host.id
  }

  async exec(command: string, args: string[], cwd?: string): Promise<string> {
    const running = await this.session.exec(commandLine(command, args, cwd))
    running.stdin.end()
    const output = [collect(running.stdout, this.maxOutput), collect(running.stderr, this.maxOutput), running.exit] as const
    const [stdout, stderr, exit] = await Promise.all(output).catch((error: unknown) => {
      running.signal('TERM')
      running.close()
      throw error
    })
    if (exit.code === 0) return stdout
    const message = stderr.trim() || (exit.signal ? `${command} was killed by ${exit.signal}` : `${command} failed`)
    throw new CommandError(message, exit.code)
  }

  async readFile(file: string): Promise<Buffer> {
    return (await this.session.sftp()).readFile(file)
  }

  async writeFile(file: string, content: string | Buffer): Promise<void> {
    const sftp = await this.session.sftp()
    await sftp.writeFile(file, content)
    // The caller's next stat sees the remote mtime; confirm the file is there rather than guessing a time.
    await sftp.stat(file)
  }

  /**
   * Through the `stat` command, for nanosecond modified times: SFTP v3 only has whole seconds, so a save and an
   * edit by Claude in the same second would look alike to the save guard. SFTP is the fallback when it fails.
   */
  async stat(file: string): Promise<FileInfo | null> {
    try {
      const info = parseStat(await this.exec('stat', ['-L', '-c', '%s %.9Y %F', '--', file]))
      if (info) return info
    } catch (error) {
      if (error instanceof CommandError && NO_SUCH_FILE.test(error.message)) return null
    }
    return this.sftpStat(file)
  }

  private async sftpStat(file: string): Promise<FileInfo | null> {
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

  /** Through `readlink`: Coder's SFTP server only makes a path absolute, it doesn't follow links. */
  async realpath(file: string): Promise<string | null> {
    try {
      return (await this.exec('readlink', ['-f', '--', file])).replace(/\n$/, '')
    } catch (error) {
      if (error instanceof CommandError && error.exitCode !== null) return null
      throw error
    }
  }

  async removeDir(dir: string): Promise<void> {
    await this.exec('rm', ['-rf', '--', dir])
  }

  /** `options.env` is added to the remote login's environment; `options.signal` is not used (kill instead). */
  spawn(command: string, args: string[], options: MachineSpawnOptions): SpawnedProcess {
    return new ChannelProcess(this.session.exec(commandLine(command, args, options.cwd, options.env)))
  }

  homeDir(): Promise<string> {
    this.home ??= this.session.sftp().then((sftp) => sftp.realpath('.'))
    this.home.catch(() => {
      this.home = null
    })
    return this.home
  }
}
