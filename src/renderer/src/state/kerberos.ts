import type { KerberosStatus, KerberosTicket } from '@shared/models'
import { formatDuration } from './jobLabel'

/** Under this much time left, a ticket shows as about to expire. */
export const EXPIRING_MS = 30 * 60 * 1000

export interface TicketLabel {
  tone: 'ok' | 'warn' | 'bad' | 'muted'
  text: string
}

/** How a ticket reads now: valid for how long, about to expire, expired, none, or unreadable. */
export function ticketLabel(ticket: KerberosTicket, now: number): TicketLabel {
  if (ticket.state === 'unknown') return { tone: 'muted', text: "ticket can't be read here" }
  if (ticket.state === 'none') return { tone: 'muted', text: 'no ticket' }
  const left = ticket.expiresAt === null ? null : ticket.expiresAt - now
  // klist says valid but its end time has passed (the two clocks a second apart): it has expired by now.
  if (ticket.state === 'expired' || (left !== null && left <= 0)) {
    return { tone: 'bad', text: left === null ? 'expired' : `expired ${formatDuration(-left)} ago` }
  }
  if (left === null) return { tone: 'ok', text: 'valid' }
  if (left <= EXPIRING_MS) return { tone: 'warn', text: `expires in ${formatDuration(left)}` }
  return { tone: 'ok', text: `valid for ${formatDuration(left)}` }
}

/** Whether a machine shows Kerberos in the sidebar: set up in Loom, or holding a ticket from your own kinit. */
export function showsKerberos(status: KerberosStatus | undefined): boolean {
  if (!status) return false
  return status.principal !== null || status.ticket?.state === 'valid' || status.ticket?.state === 'expired'
}
