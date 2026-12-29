import { useState, type FormEvent } from 'react'
import { errorText } from '../state/hosts'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { ConfirmButton } from './ConfirmButton'

/**
 * Kerberos on one machine, under its line on Repos (which says how the ticket stands): set up once (principal and password, stored encrypted by the OS), then Renew runs kinit.
 * The password goes from here to main once and never comes back.
 */
export function KerberosRow({ hostId }: { hostId: string | null }) {
  const status = useLoom((s) => s.kerberos[hostId ?? 'local'])
  const setupKerberos = useLoom((s) => s.setupKerberos)
  const renewKerberos = useLoom((s) => s.renewKerberos)
  const forgetKerberos = useLoom((s) => s.forgetKerberos)
  const [editing, setEditing] = useState(false)
  const [principal, setPrincipal] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (reason) {
      setError(errorText(reason))
      return false
    } finally {
      setBusy(false)
    }
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (await run(() => setupKerberos(hostId, principal, password))) {
      setEditing(false)
      setPassword('')
    }
  }

  if (!status) return null
  if (editing) {
    return (
      <form className="repos-kerberos editing" onSubmit={(event) => void save(event)}>
        <input
          value={principal}
          onChange={(event) => setPrincipal(event.target.value)}
          placeholder="you@EXAMPLE.COM"
          aria-label="Kerberos principal"
          spellCheck={false}
          autoFocus
        />
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Password"
          aria-label="Kerberos password"
          autoComplete="off"
        />
        <button className="primary small" type="submit" disabled={busy || !principal.trim() || !password}>
          {busy ? 'Running kinit…' : 'Save and get ticket'}
        </button>
        <button
          className="ghost small"
          type="button"
          onClick={() => {
            setEditing(false)
            setPassword('')
            setError(null)
          }}
        >
          Cancel
        </button>
        <p className="repos-kerberos-note muted">
          Stored encrypted by your OS and only ever given to kinit on this machine, never to Claude.
        </p>
        {error && <p className="repos-kerberos-note error-text">{error}</p>}
      </form>
    )
  }

  const ready = status.principal !== null && status.hasPassword
  const age = status.renewedAt && timeAgo(new Date(status.renewedAt).toISOString())
  const renewed = age && (age === 'now' ? 'renewed just now' : `renewed ${age} ago`)
  const who = status.principal ?? status.ticket?.principal
  return (
    <div className="repos-kerberos">
      {who && <span>{who}</span>}
      {ready ? (
        renewed && <span className="muted">{renewed}</span>
      ) : (
        <span className="muted">{who ? 'Store the password to renew here.' : 'Set up once, then renew the ticket with a click.'}</span>
      )}
      <span className="spacer" />
      {ready ? (
        <>
          <button className="small" disabled={busy} onClick={() => void run(() => renewKerberos(hostId))}>
            {busy ? 'Running kinit…' : 'Renew ticket'}
          </button>
          <button
            className="ghost small"
            onClick={() => {
              setPrincipal(status.principal ?? '')
              setEditing(true)
            }}
          >
            Change
          </button>
          <ConfirmButton
            label="Forget"
            confirmLabel="Forget password?"
            title="Delete the stored password (tickets already issued last until they expire)"
            className="ghost small"
            onConfirm={() => forgetKerberos(hostId)}
          />
        </>
      ) : (
        <button
          className="small"
          onClick={() => {
            setPrincipal(who ?? '')
            setEditing(true)
          }}
        >
          Set up
        </button>
      )}
      {error && <p className="repos-kerberos-note error-text">{error}</p>}
    </div>
  )
}
