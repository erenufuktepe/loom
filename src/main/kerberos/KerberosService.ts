import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import type { KerberosStatus, KerberosTicket } from '../../shared/models'
import type { ProcessMachine } from '../machines/Machine'
import type { SettingsStore } from '../settings/SettingsStore'

/** Where the password lives: Loom's encrypted secrets (OS keychain / DPAPI); tests pass a map. */
export interface SecretValues {
  get<T>(key: string): T | undefined
  set(key: string, value: unknown): void
  delete(...keys: string[]): void
}

const KINIT_TIMEOUT_MS = 30_000
const OUTPUT_GRACE_MS = 500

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

  /** What's set up for a machine, and with `readTicket` its ticket now (any machine, set up in Loom or not). */
  async status(hostId: string | null, readTicket = true): Promise<KerberosStatus> {
    const principal = this.settings.get<string>(principalKey(hostId))
    const renewedAt = this.settings.get<number>(renewedKey(hostId))
    const hasPassword = Boolean(this.secrets.get<string>(passwordKey(hostId)))
    const ticket = readTicket ? await this.ticket(hostId).catch(() => null) : null
    return { principal, hasPassword, renewedAt, ticket }
  }

  /** Saves the principal and password, then gets a ticket with them; nothing is kept if kinit refuses them. */
  async setup(hostId: string | null, principal: string, password: string): Promise<KerberosStatus> {
    const name = principal.trim()
    // One starting with a dash would be an option to kinit.
    if (!name || name.startsWith('-')) throw new Error('Enter your Kerberos principal, like you@EXAMPLE.COM.')
    if (!password) throw new Error('Enter your password.')
    await this.kinit(hostId, name, password)
    // First, since it throws on a system without secure storage: a principal alone would look set up.
    this.secrets.set(passwordKey(hostId), password)
    this.settings.set(principalKey(hostId), name)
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
    const { stderr } = child as { stderr?: Readable }
    child.stdout.on('data', collect)
    stderr?.on('data', collect)
    // kinit can end without reading the password (a bad principal); its exit says why.
    child.stdin.on('error', () => {})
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
    // The exit can come before the last of its output, which is the reason it failed.
    if (code !== 0) await Promise.race([Promise.all([ended(child.stdout), ended(stderr)]), delay(OUTPUT_GRACE_MS)])
    if (code !== 0) throw new Error(kinitFailure(output.split(password).join('•••'), hostId))
  }

  private async ticket(hostId: string | null): Promise<KerberosTicket> {
    const machine = await this.machine(hostId)
    // Windows' own klist.exe lists Windows logon tickets, not kinit's cache.
    if (machine.hostId === null && process.platform === 'win32') return { state: 'unknown', principal: null, expiresAt: null }
    return parseTicket(await machine.exec('bash', ['-lc', KLIST_SCRIPT]))
  }
}

/** kinit for the machine: Heimdal (macOS) reads a piped password only with `--password-file=STDIN`; MIT reads stdin. */
export function kinitCommand(machine: Pick<ProcessMachine, 'hostId'>, principal: string): [string, string[]] {
  if (machine.hostId === null && process.platform === 'win32') return ['kinit', [principal]]
  const script =
    'if kinit --version 2>&1 | grep -qi heimdal; then exec kinit --password-file=STDIN "$1"; else exec kinit "$1"; fi'
  return ['bash', ['-lc', script, 'loom-kinit', principal]]
}

/**
 * klist in the C locale (fixed date formats), whether the ticket is valid (`klist -s`, MIT and Heimdal), and the
 * machine's own clock: klist prints the machine's local time, which may be in another zone than this computer.
 */
const KLIST_SCRIPT = [
  'export LC_ALL=C LANG=C',
  'if klist -s 2>/dev/null; then echo LOOM_VALID=1; else echo LOOM_VALID=0; fi',
  "echo \"LOOM_WALL=$(date '+%Y-%m-%d %H:%M:%S')\"",
  'echo "LOOM_EPOCH=$(date +%s)"',
  'klist 2>/dev/null || true',
].join('\n')

/** The ticket in `KLIST_SCRIPT`'s output: valid or not, whose, and when it ends. */
export function parseTicket(output: string): KerberosTicket {
  const valid = /^LOOM_VALID=1$/m.test(output)
  const principal = /^\s*(?:Default principal|Principal):\s*(\S+)/m.exec(output)?.[1] ?? null
  const expiry = ticketExpiry(output)
  const wall = /^LOOM_WALL=(.+)$/m.exec(output)?.[1]
  const epoch = Number(/^LOOM_EPOCH=(\d+)$/m.exec(output)?.[1])
  const wallAsUtc = wall ? clockTime(wall.trim()) : null
  const expiryAsUtc = expiry ? clockTime(expiry) : null
  // Both times read as if UTC; the machine's offset is how far its wall clock is from its epoch.
  const expiresAt =
    expiryAsUtc !== null && wallAsUtc !== null && Number.isFinite(epoch) ? expiryAsUtc - (wallAsUtc - epoch * 1000) : null
  const state = valid ? 'valid' : principal || expiry ? 'expired' : 'none'
  return { state, principal, expiresAt }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A klist or `date` time read as UTC: MIT's `12/16/26 19:00:00`, Heimdal's `Dec 16 19:00:00 2026`, ISO-like. */
export function clockTime(text: string): number | null {
  const at = (year: number, month: number, day: number, h: string, m: string, s: string) =>
    Date.UTC(year < 100 ? 2000 + year : year, month - 1, day, Number(h), Number(m), Number(s))
  let match = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})$/.exec(text)
  if (match) return at(Number(match[3]), Number(match[1]), Number(match[2]), match[4]!, match[5]!, match[6]!)
  match = /^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(text)
  if (match && MONTHS.includes(match[1]!)) {
    return at(Number(match[6]), MONTHS.indexOf(match[1]!) + 1, Number(match[2]), match[3]!, match[4]!, match[5]!)
  }
  match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(text)
  if (match) return at(Number(match[1]), Number(match[2]), Number(match[3]), match[4]!, match[5]!, match[6]!)
  return null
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

function ended(stream: Readable | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!stream || stream.readableEnded || stream.destroyed) resolve()
    else stream.once('end', resolve).once('close', resolve)
  })
}

function missing(error: Error): boolean {
  return (error as { code?: unknown }).code === 'ENOENT'
}

const where = (hostId: string | null) => (hostId === null ? 'this computer' : 'the workspace')
const machineKey = (hostId: string | null) => hostId ?? 'local'
const principalKey = (hostId: string | null) => `kerberos.principal.${machineKey(hostId)}`
const renewedKey = (hostId: string | null) => `kerberos.renewedAt.${machineKey(hostId)}`
const passwordKey = (hostId: string | null) => `kerberos.password.${machineKey(hostId)}`
