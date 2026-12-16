import type { KerberosStatus } from '../../shared/models'
import type { ProcessMachine } from '../machines/Machine'
import type { SettingsStore } from '../settings/SettingsStore'

/** Where the password lives: Loom's encrypted secrets (OS keychain / DPAPI); tests pass a map. */
export interface SecretValues {
  get<T>(key: string): T | undefined
  set(key: string, value: unknown): void
  delete(...keys: string[]): void
}

const KINIT_TIMEOUT_MS = 30_000

/**
 * Gets Kerberos tickets with `kinit` on this computer or a Coder workspace, with a password stored once (encrypted).
 * The password only ever goes to kinit's stdin: never an argument, an environment variable, a file or Claude.
 */
export class KerberosService {
  constructor(
    private readonly settings: Pick<SettingsStore, 'get' | 'set' | 'delete'>,
    private readonly secrets: SecretValues,
    private readonly machine: (hostId: string | null) => Promise<ProcessMachine>,
    private readonly now: () => number = Date.now,
  ) {}

  /** What's set up for a machine; `ticket` comes from klist, and is only read when `readTicket`. */
  async status(hostId: string | null, readTicket = true): Promise<KerberosStatus> {
    const principal = this.settings.get<string>(principalKey(hostId))
    const renewedAt = this.settings.get<number>(renewedKey(hostId))
    const hasPassword = Boolean(this.secrets.get<string>(passwordKey(hostId)))
    const expires = principal && readTicket ? await this.expires(hostId).catch(() => null) : null
    return { principal, hasPassword, renewedAt, expires }
  }

  /** Saves the principal and password, then gets a ticket with them; nothing is kept if kinit refuses them. */
  async setup(hostId: string | null, principal: string, password: string): Promise<KerberosStatus> {
    const name = principal.trim()
    if (!name) throw new Error('Enter your Kerberos principal, like you@EXAMPLE.COM.')
    if (!password) throw new Error('Enter your password.')
    await this.kinit(hostId, name, password)
    this.settings.set(principalKey(hostId), name)
    this.secrets.set(passwordKey(hostId), password)
    this.settings.set(renewedKey(hostId), this.now())
    return this.status(hostId)
  }

  /** Runs kinit with the stored principal and password. */
  async renew(hostId: string | null): Promise<KerberosStatus> {
    const principal = this.settings.get<string>(principalKey(hostId))
    const password = this.secrets.get<string>(passwordKey(hostId))
    if (!principal || !password) throw new Error('Set up Kerberos for this machine first.')
    await this.kinit(hostId, principal, password)
    this.settings.set(renewedKey(hostId), this.now())
    return this.status(hostId)
  }

  /** Deletes the stored password and principal; tickets already issued stay until they expire. */
  forget(hostId: string | null): void {
    this.secrets.delete(passwordKey(hostId))
    this.settings.delete(principalKey(hostId))
    this.settings.delete(renewedKey(hostId))
  }

  private async kinit(hostId: string | null, principal: string, password: string): Promise<void> {
    const machine = await this.machine(hostId)
    const [command, args] = kinitCommand(machine, principal)
    const child = machine.spawn(command, args, { env: machine.hostId === null ? process.env : {} })
    let output = ''
    const collect = (chunk: Buffer | string) => {
      output = (output + chunk.toString()).slice(-2000)
    }
    child.stdout.on('data', collect)
    ;(child as { stderr?: NodeJS.ReadableStream }).stderr?.on('data', collect)
    const exited = new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGTERM')
        reject(new Error("kinit didn't finish in 30 s."))
      }, KINIT_TIMEOUT_MS)
      child.on('exit', (code: number | null) => {
        clearTimeout(timer)
        resolve(code)
      })
      child.on('error', (error: Error) => {
        clearTimeout(timer)
        reject(missing(error) ? new Error(`kinit isn't installed on ${where(hostId)}.`) : error)
      })
    })
    child.stdin.end(`${password}\n`)
    const code = await exited
    if (code !== 0) throw new Error(kinitFailure(output.split(password).join('•••'), hostId))
  }

  private async expires(hostId: string | null): Promise<string | null> {
    const machine = await this.machine(hostId)
    // Windows' own klist.exe lists Windows logon tickets, not kinit's cache: no expiry is shown there.
    if (machine.hostId === null && process.platform === 'win32') return null
    const output = await machine.exec('bash', ['-lc', 'klist 2>/dev/null || true'])
    return ticketExpiry(output)
  }
}

/** kinit for the machine: Heimdal (macOS) reads a piped password only with `--password-file=STDIN`; MIT reads stdin. */
export function kinitCommand(machine: Pick<ProcessMachine, 'hostId'>, principal: string): [string, string[]] {
  if (machine.hostId === null && process.platform === 'win32') return ['kinit', [principal]]
  const script =
    'if kinit --version 2>&1 | grep -qi heimdal; then exec kinit --password-file=STDIN "$1"; else exec kinit "$1"; fi'
  return ['bash', ['-lc', script, 'loom-kinit', principal]]
}

/** The end time of the ticket-granting ticket in klist's output (MIT or Heimdal), as klist prints it. */
export function ticketExpiry(klist: string): string | null {
  const line = klist.split('\n').find((row) => /\bkrbtgt\//.test(row))
  if (!line) return null
  const columns = line.trim().split(/\s{2,}/)
  return columns.length >= 3 ? columns[1]! : null
}

function kinitFailure(output: string, hostId: string | null): string {
  const text = output.trim()
  if (/password incorrect|preauthentication failed/i.test(text)) return 'Kerberos refused the password.'
  if (/not found in kerberos database|client not found/i.test(text)) return "Kerberos doesn't know that principal."
  if (/command not found|not recognized/i.test(text)) return `kinit isn't installed on ${where(hostId)}.`
  return text ? `kinit failed: ${text}` : 'kinit failed.'
}

function missing(error: Error): boolean {
  return (error as { code?: unknown }).code === 'ENOENT'
}

const where = (hostId: string | null) => (hostId === null ? 'this computer' : 'the workspace')
const machineKey = (hostId: string | null) => hostId ?? 'local'
const principalKey = (hostId: string | null) => `kerberos.principal.${machineKey(hostId)}`
const renewedKey = (hostId: string | null) => `kerberos.renewedAt.${machineKey(hostId)}`
const passwordKey = (hostId: string | null) => `kerberos.password.${machineKey(hostId)}`
