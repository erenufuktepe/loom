import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { posix } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  KerberosService,
  clockTime,
  kinitCommand,
  parseTicket,
  ticketExpiry,
  type SecretValues,
} from '../../../src/main/kerberos/KerberosService'
import type { ProcessMachine } from '../../../src/main/machines/Machine'

class FakeKinit extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  exitCode: number | null = null
  kill() {
    this.killed = true
    return true
  }
}

/** A workspace whose kinit exits with `code`, after printing `output`; it records what it was run with. */
class FakeMachine {
  readonly hostId = 'h1'
  readonly path = posix
  runs: { command: string; args: string[]; stdin: string }[] = []
  code = 0
  output = ''
  /** The output arrives after the exit, as it can from a real process. */
  lateOutput = false
  klist = ''

  spawn(command: string, args: string[]) {
    const child = new FakeKinit()
    const run = { command, args, stdin: '' }
    this.runs.push(run)
    child.stdin.on('data', (chunk: Buffer) => (run.stdin += chunk.toString()))
    child.stdin.on('finish', () => {
      const say = () => {
        child.stderr.end(this.output)
        child.stdout.end()
      }
      if (!this.lateOutput) say()
      setImmediate(() => {
        child.emit('exit', this.code)
        if (this.lateOutput) setImmediate(say)
      })
    })
    return child
  }

  exec() {
    return Promise.resolve(this.klist)
  }
}

class MapSettings {
  values = new Map<string, unknown>()
  get<T>(key: string) {
    return (this.values.has(key) ? this.values.get(key) : null) as T | null
  }
  set(key: string, value: unknown) {
    this.values.set(key, value)
  }
  delete(key: string) {
    this.values.delete(key)
  }
}

describe('KerberosService', () => {
  let machine: FakeMachine
  let settings: MapSettings
  let secrets: Map<string, unknown>
  let kerberos: KerberosService

  beforeEach(() => {
    machine = new FakeMachine()
    settings = new MapSettings()
    secrets = new Map()
    const secretValues: SecretValues = {
      get: <T>(key: string) => secrets.get(key) as T | undefined,
      set: (key, value) => void secrets.set(key, value),
      delete: (...keys) => keys.forEach((key) => secrets.delete(key)),
    }
    const onMachine = () => Promise.resolve(machine as unknown as ProcessMachine)
    kerberos = new KerberosService(settings, secretValues, onMachine, () => 1000)
  })

  it('gives kinit the password on stdin only, then keeps the principal and the password', async () => {
    machine.klist = [
      'LOOM_VALID=1',
      'LOOM_WALL=2026-12-16 09:00:00',
      `LOOM_EPOCH=${Date.UTC(2026, 11, 16, 9) / 1000}`,
      'Default principal: me@EXAMPLE.COM',
      'Valid starting     Expires            Service principal',
      '12/16/26 09:00:00  12/16/26 19:00:00  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
    ].join('\n')
    const status = await kerberos.setup('h1', ' me@EXAMPLE.COM ', 'hunter2')
    expect(machine.runs).toHaveLength(1)
    expect(machine.runs[0]!.stdin).toBe('hunter2\n')
    expect(JSON.stringify(machine.runs[0]!.args)).not.toContain('hunter2')
    expect(machine.runs[0]!.args).toContain('me@EXAMPLE.COM')
    expect(status).toEqual({
      principal: 'me@EXAMPLE.COM',
      hasPassword: true,
      renewedAt: 1000,
      ticket: { state: 'valid', principal: 'me@EXAMPLE.COM', expiresAt: Date.UTC(2026, 11, 16, 19) },
    })
    expect(secrets.get('kerberos.password.h1')).toBe('hunter2')
  })

  it('keeps nothing when Kerberos refuses the password, and never repeats it in the error', async () => {
    machine.code = 1
    machine.output = 'kinit: Password incorrect while getting initial credentials (hunter2)'
    const refused = kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    await expect(refused).rejects.toThrow('Kerberos refused the password.')
    machine.output = 'kinit: something odd with hunter2'
    const error = await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2').catch((reason: Error) => reason)
    expect(String(error)).not.toContain('hunter2')
    expect(secrets.size).toBe(0)
    expect(await kerberos.status('h1')).toMatchObject({ principal: null, hasPassword: false })
  })

  it('gives the reason kinit failed even when it arrives after the exit', async () => {
    machine.code = 1
    machine.output = 'kinit: Password incorrect while getting initial credentials'
    machine.lateOutput = true
    await expect(kerberos.setup('h1', 'me@EXAMPLE.COM', 'x')).rejects.toThrow('Kerberos refused the password.')
  })

  it('keeps no principal when the password cannot be stored', async () => {
    const noStorage: SecretValues = {
      get: () => undefined,
      set: () => {
        throw new Error('no secure storage')
      },
      delete: () => {},
    }
    const service = new KerberosService(settings, noStorage, () => Promise.resolve(machine as unknown as ProcessMachine))
    await expect(service.setup('h1', 'me@EXAMPLE.COM', 'x')).rejects.toThrow('no secure storage')
    expect(settings.values.size).toBe(0)
  })

  it('refuses a principal kinit would read as an option', async () => {
    await expect(kerberos.setup('h1', '-k', 'x')).rejects.toThrow('Enter your Kerberos principal')
    expect(machine.runs).toEqual([])
  })

  it('renews with what is stored, and asks for setup first', async () => {
    await expect(kerberos.renew('h1')).rejects.toThrow('Set up Kerberos')
    await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    await kerberos.renew('h1')
    expect(machine.runs.map((run) => run.stdin)).toEqual(['hunter2\n', 'hunter2\n'])
  })

  it('forgets the password and principal', async () => {
    await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    kerberos.forget('h1')
    expect(secrets.size).toBe(0)
    expect(await kerberos.status('h1')).toEqual({
      principal: null,
      hasPassword: false,
      renewedAt: null,
      ticket: { state: 'none', principal: null, expiresAt: null },
    })
  })

  it("reads a machine's ticket without any setup, and skips it when asked to", async () => {
    machine.klist = ['LOOM_VALID=0', 'LOOM_WALL=2026-12-16 09:00:00', 'LOOM_EPOCH=0', 'Default principal: you@X'].join('\n')
    expect((await kerberos.status('h1')).ticket).toMatchObject({ state: 'expired', principal: 'you@X' })
    expect((await kerberos.status('h1', false)).ticket).toBeNull()
  })
})

describe('parseTicket', () => {
  const out = (valid: boolean, ...klist: string[]) =>
    // The machine's wall clock says 10:00 while it is 09:00 UTC: one hour east of UTC.
    [`LOOM_VALID=${valid ? 1 : 0}`, 'LOOM_WALL=2026-12-16 10:00:00', `LOOM_EPOCH=${Date.UTC(2026, 11, 16, 9) / 1000}`, ...klist].join('\n')

  it("turns klist's local end time into a moment, using the machine's own offset", () => {
    const ticket = parseTicket(
      out(true, 'Default principal: me@X', '12/16/2026 08:00:00  12/16/2026 18:00:00  krbtgt/X@X'),
    )
    expect(ticket).toEqual({ state: 'valid', principal: 'me@X', expiresAt: Date.UTC(2026, 11, 16, 17) })
  })

  it('reads Heimdal, an expired ticket and no ticket at all', () => {
    const heimdal = out(false, '        Principal: me@X', 'Dec 16 08:00:00 2026  Dec 16 09:30:00 2026  krbtgt/X@X')
    expect(parseTicket(heimdal)).toEqual({ state: 'expired', principal: 'me@X', expiresAt: Date.UTC(2026, 11, 16, 8, 30) })
    expect(parseTicket(out(false))).toEqual({ state: 'none', principal: null, expiresAt: null })
  })
})

describe('clockTime', () => {
  it('reads MIT, Heimdal and date times as UTC, and nothing else', () => {
    expect(clockTime('12/16/26 19:00:00')).toBe(Date.UTC(2026, 11, 16, 19))
    expect(clockTime('Dec 6 07:05:09 2026')).toBe(Date.UTC(2026, 11, 6, 7, 5, 9))
    expect(clockTime('2026-12-16 19:00:00')).toBe(Date.UTC(2026, 11, 16, 19))
    expect(clockTime('Foo 16 19:00:00 2026')).toBeNull()
    expect(clockTime('soon')).toBeNull()
  })
})

describe('kinitCommand', () => {
  it('passes the principal as an argument to a fixed script on a workspace, never inside it', () => {
    const [command, args] = kinitCommand({ hostId: 'h1' }, "me'; rm -rf ~;@X")
    expect(command).toBe('bash')
    expect(args[0]).toBe('-lc')
    expect(args[1]).not.toContain('rm -rf')
    expect(args.at(-1)).toBe("me'; rm -rf ~;@X")
  })
})

describe('ticketExpiry', () => {
  it("reads the ticket-granting ticket's end time from MIT and Heimdal klist", () => {
    const mit = [
      'Ticket cache: FILE:/tmp/krb5cc_1000',
      'Default principal: me@EXAMPLE.COM',
      '',
      'Valid starting       Expires              Service principal',
      '12/16/2026 09:00:00  12/16/2026 19:00:00  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
      '\trenew until 12/23/2026 09:00:00',
    ].join('\n')
    const heimdal = [
      'Credentials cache: API:1',
      '        Principal: me@EXAMPLE.COM',
      '',
      '  Issued                Expires               Principal',
      'Dec 16 09:00:00 2026  Dec 16 19:00:00 2026  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
    ].join('\n')
    expect(ticketExpiry(mit)).toBe('12/16/2026 19:00:00')
    expect(ticketExpiry(heimdal)).toBe('Dec 16 19:00:00 2026')
    expect(ticketExpiry('klist: No credentials cache found')).toBeNull()
  })
})
