import { spawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Duplex } from 'node:stream'
import ssh2, { type AnyAuthMethod, type AuthHandlerMiddleware, type ConnectConfig } from 'ssh2'
import type { Host, ServerInput, ServerProblem } from '../../shared/models'
import { runCommand } from '../platform/runCommand'
import type { SecretValues } from '../kerberos/KerberosService'
import { SshMachine } from './SshMachine'
import { fingerprintOf, judgeKey, keyAlgorithms, parseKnownKeys, type KeyVerdict, type KnownKey } from './hostKeys'
import { configuredServers, expandHome, parseAddress, parseRoute, type ServerRoute } from './sshConfig'
import { connectSsh, type SshSession } from './SshSession'

// Not a named import: Node doesn't see that one in ssh2's CommonJS, only the bundled app would tell.
const { utils } = ssh2

const READY_TIMEOUT_MS = 20_000
const TOOL_TIMEOUT_MS = 10_000
const WINDOWS_AGENT = '\\\\.\\pipe\\openssh-ssh-agent'

/** What you typed to sign in to a server: kept encrypted, sent only to that server (a passphrase never leaves here). */
export interface ServerSecret {
  password?: string
  passphrase?: string
}

/** A server's address and how to sign in, before or after it is a host. */
type Target = Pick<Host, 'address'> & Partial<Pick<Host, 'identityFile' | 'hostKey'>>

/** A connection that needs something from you; `problem` says what, `message` in words. */
export class ServerProblemError extends Error {
  /** `needsYou`: trying again by itself won't help, and a server may block an address after a few failed sign-ins. */
  constructor(
    readonly problem: ServerProblem,
    readonly needsYou = false,
  ) {
    super(problem.message)
  }
}

interface SshServersDeps {
  secrets: SecretValues
  /** Runs `ssh` and `ssh-keygen` (tests replace it). */
  run?: (command: string, args: string[]) => Promise<string>
  /** The SSH agent's socket; null for none. */
  agent?: string | null
}

/** A private key file: ready to use, or locked by a passphrase Loom doesn't have. */
type KeyFile = { path: string; data: Buffer; passphrase?: string } | { path: string; locked: 'missing' | 'wrong' }

/**
 * Your own servers over SSH: `~/.ssh/config` (read by `ssh -G`, so includes, jump hosts and patterns count), its keys,
 * the agent and known_hosts, or a password. A server whose key isn't known yet is refused until you trust it.
 */
export class SshServers {
  private readonly run: (command: string, args: string[]) => Promise<string>
  private readonly agent: string | null

  constructor(private readonly deps: SshServersDeps) {
    this.run = deps.run ?? ((command, args) => runCommand(command, args, undefined, TOOL_TIMEOUT_MS))
    this.agent =
      deps.agent !== undefined ? deps.agent : (process.env.SSH_AUTH_SOCK ?? (process.platform === 'win32' ? WINDOWS_AGENT : null))
  }

  configured(): string[] {
    return configuredServers()
  }

  /** Connects to a server already in Loom with what is stored for it. */
  open(host: Host): Promise<SshSession> {
    return this.connect(host, this.secretOf(host.id))
  }

  /**
   * Tries a server before it is added or changed, and checks Loom can work there. Resolves with the key it trusted,
   * null when known_hosts already has it; rejects with `ServerProblemError` when you have to do something.
   */
  async check(input: ServerInput, stored: Host | null): Promise<{ hostKey: string | null; secret: ServerSecret }> {
    const sameServer = stored?.address === input.address
    // What's stored was typed for the old address: never sent to another server.
    const secret: ServerSecret = { ...(sameServer ? this.secretOf(stored.id) : {}) }
    if (input.password) secret.password = input.password
    if (input.passphrase) secret.passphrase = input.passphrase
    const hostKey = input.trust ?? (sameServer ? (stored.hostKey ?? null) : null)
    const session = await this.connect({ address: input.address, identityFile: input.identityFile, hostKey }, secret)
    try {
      await checkServer(session)
    } finally {
      session.close()
    }
    return { hostKey, secret }
  }

  remember(hostId: string, secret: ServerSecret): void {
    if (secret.password || secret.passphrase) this.deps.secrets.set(secretKey(hostId), secret)
    else this.forget(hostId)
  }

  forget(hostId: string): void {
    if (this.deps.secrets.get(secretKey(hostId))) this.deps.secrets.delete(secretKey(hostId))
  }

  private secretOf(hostId: string): ServerSecret {
    return this.deps.secrets.get<ServerSecret>(secretKey(hostId)) ?? {}
  }

  private async connect(target: Target, secret: ServerSecret): Promise<SshSession> {
    const route = await this.route(target)
    const known = await this.knownKeys(route)
    const trusted = target.hostKey ?? null
    const keys = await this.keyFiles(target.identityFile ? [expandHome(target.identityFile)] : route.identityFiles, secret.passphrase)
    if (target.identityFile && keys.length === 0) {
      throw new ServerProblemError({ kind: 'failed', message: `Can't read a private key from ${target.identityFile}.` })
    }
    let refused: { verdict: KeyVerdict; fingerprint: string } | null = null
    let accepts: string[] | null = null
    const methods = this.methods(route, keys, secret, target.identityFile != null)
    const authHandler: AuthHandlerMiddleware = (left, _partial, next) => {
      if (left) accepts ??= left
      next(methods.shift() ?? (false as never))
    }
    const config: ConnectConfig = {
      username: route.user,
      readyTimeout: READY_TIMEOUT_MS,
      keepaliveInterval: 15_000,
      algorithms: { serverHostKey: keyAlgorithms(known, trusted) as never },
      authHandler,
      hostVerifier: (key: Buffer) => {
        const verdict = judgeKey(key, known, trusted)
        if (verdict !== 'trusted') refused = { verdict, fingerprint: fingerprintOf(key) }
        return verdict === 'trusted'
      },
    }
    const proxy = this.proxy(route)
    let proxyError = ''
    proxy?.stderr?.on('data', (chunk: Buffer) => (proxyError = (proxyError + chunk.toString()).slice(-500)))
    try {
      const session = await connectSsh(
        proxy
          ? { ...config, sock: Duplex.from({ readable: proxy.stdout!, writable: proxy.stdin! }) }
          : { ...config, host: route.hostname, port: route.port },
      )
      if (proxy) {
        session.onClose(() => proxy.kill())
        proxy.once('close', () => session.close())
      }
      return session
    } catch (error) {
      proxy?.kill()
      throw new ServerProblemError(
        refused ? keyProblem(refused, knownName(route)) : signInProblem(error, { route, accepts, keys, secret, proxyError: proxyError.trim() }),
        refused !== null || (error as { level?: string }).level === 'client-authentication',
      )
    }
  }

  private async route(target: Target): Promise<ServerRoute> {
    const address = parseAddress(target.address)
    if (!address) throw new ServerProblemError({ kind: 'failed', message: 'Write the server as name, user@name or user@name:port.' })
    const { user, host, port } = address
    const args = ['-G', ...(port ? ['-p', String(port)] : []), ...(user ? ['-l', user] : []), '--', host]
    try {
      const route = parseRoute(await this.run('ssh', args))
      if (route.hostname && route.user) return route
    } catch {
      // No ssh on this computer (or a config it can't read): the address as typed, with the usual keys.
    }
    const folder = join(homedir(), '.ssh')
    return {
      hostname: host,
      port: port ?? 22,
      user: user ?? userInfo().username,
      identityFiles: ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((name) => join(folder, name)),
      identitiesOnly: false,
      identityAgent: null,
      proxyJump: null,
      proxyCommand: null,
      knownHostsFiles: [join(folder, 'known_hosts')],
      hostKeyAlias: null,
    }
  }

  /** `ssh-keygen -F` reads known_hosts, since names in it are often hashed. It fails when a file has no such server. */
  private async knownKeys(route: ServerRoute): Promise<KnownKey[]> {
    const name = knownName(route)
    const found = await Promise.all(
      route.knownHostsFiles.map((file) => this.run('ssh-keygen', ['-F', name, '-f', file]).then(parseKnownKeys, () => [])),
    )
    return found.flat()
  }

  private async keyFiles(paths: string[], passphrase: string | undefined): Promise<KeyFile[]> {
    const read = await Promise.all(
      paths.map(async (path): Promise<KeyFile[]> => {
        const data = await readFile(path).catch(() => null)
        if (!data) return []
        const plain = utils.parseKey(data)
        if (!(plain instanceof Error)) return [{ path, data }]
        if (!/encrypted|passphrase/i.test(plain.message)) return []
        if (!passphrase) return [{ path, locked: 'missing' }]
        return utils.parseKey(data, passphrase) instanceof Error ? [{ path, locked: 'wrong' }] : [{ path, data, passphrase }]
      }),
    )
    return read.flat()
  }

  /** What to try, in order. Named keys come before the agent's: a server gives up after a few wrong ones. */
  private methods(route: ServerRoute, keys: KeyFile[], secret: ServerSecret, named: boolean): AnyAuthMethod[] {
    const username = route.user
    const files = keys.flatMap((key): AnyAuthMethod[] =>
      'data' in key ? [{ type: 'publickey', username, key: key.data, passphrase: key.passphrase }] : [],
    )
    const socket = route.identityAgent?.toLowerCase() === 'none' ? null : this.agentSocket(route.identityAgent)
    const agent: AnyAuthMethod[] = socket ? [{ type: 'agent', username, agent: socket }] : []
    const { password } = secret
    const typed: AnyAuthMethod[] = password
      ? [
          { type: 'password', username, password },
          {
            type: 'keyboard-interactive',
            username,
            // Only a single hidden question can be the password; a one-time code can't be answered here.
            prompt: (_name, _instructions, _lang, prompts, finish) =>
              finish(prompts.length === 1 && !prompts[0]!.echo ? [password] : prompts.map(() => '')),
          },
        ]
      : []
    const byKey = named || route.identitiesOnly ? [...files, ...agent] : [...agent, ...files]
    return [{ type: 'none', username }, ...byKey, ...typed]
  }

  private agentSocket(configured: string | null): string | null {
    if (!configured || configured === 'SSH_AUTH_SOCK') return this.agent
    return configured.startsWith('$') ? (process.env[configured.slice(1)] ?? null) : expandHome(configured)
  }

  /** The way through a jump host or your own ProxyCommand, both by the system's ssh; null for a direct connection. */
  private proxy({ proxyJump, proxyCommand, hostname, port, user }: ServerRoute): ChildProcess | null {
    const options = { stdio: 'pipe' as const, windowsHide: true }
    if (proxyJump) {
      const hops = proxyJump.split(',')
      const last = hops.pop()!
      const earlier = hops.length > 0 ? ['-J', hops.join(',')] : []
      const to = hostname.includes(':') ? `[${hostname}]:${port}` : `${hostname}:${port}`
      const target = last.startsWith('ssh://') ? last : `ssh://${last}`
      return watched(spawn('ssh', ['-o', 'BatchMode=yes', ...earlier, '-W', to, '--', target], options))
    }
    if (!proxyCommand) return null
    const values: Record<string, string> = { h: hostname, p: String(port), r: user, n: hostname, '%': '%' }
    return watched(spawn(proxyCommand.replace(/%([hprn%])/g, (_, token: string) => values[token]!), { ...options, shell: true }))
  }
}

/** Without a listener a program that isn't there would end the app. */
function watched(child: ChildProcess): ChildProcess {
  child.on('error', () => {})
  child.stdin?.on('error', () => {})
  return child
}

function secretKey(hostId: string): string {
  return `ssh.${hostId}`
}

/** The server's name in known_hosts: with its port unless that's 22. */
function knownName({ hostKeyAlias, hostname, port }: ServerRoute): string {
  return hostKeyAlias ?? (port === 22 ? hostname : `[${hostname}]:${port}`)
}

function keyProblem({ verdict, fingerprint }: { verdict: KeyVerdict; fingerprint: string }, name: string): ServerProblem {
  switch (verdict) {
    case 'changed':
      return { kind: 'changed-key', fingerprint, message: 'This server has a different key than the one you trusted.' }
    case 'changed-known':
      return {
        kind: 'failed',
        message: `This server's key isn't the one in your known_hosts, so Loom didn't connect. If the server was set up again, run ssh-keygen -R "${name}" and try again.`,
      }
    case 'revoked':
      return { kind: 'failed', message: "This server's key is marked as revoked in your known_hosts." }
    default:
      return { kind: 'unknown-key', fingerprint, message: "Loom hasn't connected to this server before." }
  }
}

interface Attempt {
  route: ServerRoute
  /** The ways to sign in the server offers; null when it never came to that. */
  accepts: string[] | null
  keys: KeyFile[]
  secret: ServerSecret
  proxyError: string
}

function signInProblem(error: unknown, { route, accepts, keys, secret, proxyError }: Attempt): ServerProblem {
  const { level, code, message } = error as { level?: string; code?: string; message: string }
  if (level === 'client-authentication') {
    const password = accepts?.some((method) => method === 'password' || method === 'keyboard-interactive') ?? false
    const locked = keys.find((key) => 'locked' in key)
    const byKey = accepts?.includes('publickey') ?? true
    const keyFile = byKey && locked ? locked.path : null
    if (!password && !keyFile) {
      return { kind: 'failed', message: `${route.hostname} takes only keys, and none of yours for ${route.user} was accepted.` }
    }
    const wrongPhrase = keyFile !== null && locked && 'locked' in locked && locked.locked === 'wrong'
    return {
      kind: 'sign-in',
      user: route.user,
      password,
      keyFile,
      message: wrongPhrase
        ? "That passphrase doesn't open the key."
        : secret.password
          ? `${route.hostname} didn't accept that password for ${route.user}.`
          : `${route.hostname} didn't accept your keys for ${route.user}.`,
    }
  }
  if (proxyError) return { kind: 'failed', message: proxyError }
  return { kind: 'failed', message: explainSocketError(route, code, message) }
}

function explainSocketError({ hostname, port }: ServerRoute, code: string | undefined, message: string): string {
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `There's no server called ${hostname}. Check the name, or your VPN.`
  if (code === 'ECONNREFUSED') return `${hostname} refuses connections on port ${port}. Is SSH running there?`
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || /timed out/i.test(message)) {
    return `${hostname} doesn't answer. Is it on, and on this network?`
  }
  return `Can't connect to ${hostname}: ${message}`
}

/** Loom runs shell commands and reads files over SFTP, and both have to see the same folders. */
async function checkServer(session: SshSession): Promise<void> {
  const machine = new SshMachine('', session)
  const failed = (message: string) => new ServerProblemError({ kind: 'failed', message })
  const system = await machine.exec('uname', ['-s']).catch(() => {
    throw failed('Connected, but it has no Linux shell. Loom works with Linux servers.')
  })
  if (/^(MINGW|MSYS|CYGWIN)/.test(system)) throw failed('Loom works with Linux servers, not Windows ones.')
  const home = await machine.homeDir().catch(() => {
    throw failed('Connected, but it offers no SFTP, which Loom needs to read files. Turn it on in its SSH settings.')
  })
  await machine.exec('test', ['-d', home]).catch(() => {
    throw failed("Connected, but its SFTP shows other folders than its shell (some NAS boxes do), so Loom can't work there.")
  })
}
