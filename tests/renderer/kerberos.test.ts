import { describe, expect, it } from 'vitest'
import { EXPIRING_MS, showsKerberos, ticketLabel } from '../../src/renderer/src/state/kerberos'
import type { KerberosStatus, KerberosTicket } from '../../src/shared/models'

const now = Date.UTC(2026, 11, 16, 12)
const hour = 60 * 60 * 1000
const ticket = (state: KerberosTicket['state'], expiresAt: number | null = null): KerberosTicket => ({
  state,
  principal: 'me@X',
  expiresAt,
})

describe('ticketLabel', () => {
  it('reads valid, expiring and expired tickets by the time left', () => {
    expect(ticketLabel(ticket('valid', now + 3 * hour), now)).toEqual({ tone: 'ok', text: 'valid for 3h 0m' })
    expect(ticketLabel(ticket('valid', now + EXPIRING_MS), now)).toEqual({ tone: 'warn', text: 'expires in 30m 0s' })
    expect(ticketLabel(ticket('expired', now - hour), now)).toEqual({ tone: 'bad', text: 'expired 1h 0m ago' })
    expect(ticketLabel(ticket('expired'), now)).toEqual({ tone: 'bad', text: 'expired' })
  })

  it('counts a valid ticket whose end time has passed as expired', () => {
    expect(ticketLabel(ticket('valid', now - 1000), now).tone).toBe('bad')
    expect(ticketLabel(ticket('valid'), now)).toEqual({ tone: 'ok', text: 'valid' })
  })

  it('reads no ticket and an unreadable one', () => {
    expect(ticketLabel(ticket('none'), now)).toEqual({ tone: 'muted', text: 'no ticket' })
    expect(ticketLabel(ticket('unknown'), now).tone).toBe('muted')
  })
})

describe('showsKerberos', () => {
  const status = (principal: string | null, ticketState: KerberosTicket['state'] | null): KerberosStatus => ({
    principal,
    hasPassword: !!principal,
    renewedAt: null,
    ticket: ticketState ? ticket(ticketState) : null,
  })

  it('shows machines set up in Loom or holding a ticket, not the rest', () => {
    expect(showsKerberos(status('me@X', null))).toBe(true)
    expect(showsKerberos(status(null, 'valid'))).toBe(true)
    expect(showsKerberos(status(null, 'expired'))).toBe(true)
    expect(showsKerberos(status(null, 'none'))).toBe(false)
    expect(showsKerberos(status(null, 'unknown'))).toBe(false)
    expect(showsKerberos(undefined)).toBe(false)
  })
})
