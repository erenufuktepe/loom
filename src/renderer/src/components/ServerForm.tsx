import { useId, useState, type FormEvent } from 'react'
import type { Host, ServerProblem } from '@shared/models'
import { errorText } from '../state/hosts'
import { useLoom } from '../state/store'

interface Props {
  /** The server to change; null adds one. */
  host: Host | null
  /** Names from ~/.ssh/config that aren't in Loom yet. */
  suggestions?: string[]
  onDone: (host: Host) => void
  onCancel: () => void
}

/**
 * Connects to a server over SSH. It asks only for what the server turns out to need: a yes to its key the first
 * time, then a password or a key's passphrase if your keys don't let you in.
 */
export function ServerForm({ host, suggestions = [], onDone, onCancel }: Props) {
  const [address, setAddress] = useState(host?.address ?? '')
  const [label, setLabel] = useState(host?.label ?? '')
  const [identityFile, setIdentityFile] = useState(host?.identityFile ?? '')
  const [password, setPassword] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [trusted, setTrusted] = useState<string>()
  const [problem, setProblem] = useState<ServerProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const connectServer = useLoom((s) => s.connectServer)
  const id = useId()
  const asksForKey = problem?.kind === 'unknown-key' || problem?.kind === 'changed-key'
  const signIn = problem?.kind === 'sign-in' ? problem : null

  const connect = async (to = address, trust = trusted) => {
    if (busy || !to.trim()) return
    setBusy(true)
    setTrusted(trust)
    try {
      const result = await connectServer({
        hostId: host?.id,
        address: to.trim(),
        label: label.trim(),
        identityFile: identityFile.trim() || null,
        password: password || undefined,
        passphrase: passphrase || undefined,
        trust,
      })
      if (result.ok) return onDone(result.host)
      setProblem(result.problem)
    } catch (error) {
      setProblem({ kind: 'failed', message: errorText(error) })
    }
    setBusy(false)
  }

  // What was typed or trusted for one server never goes to another.
  const changeAddress = (next: string) => {
    setAddress(next)
    setTrusted(undefined)
    setPassword('')
    setPassphrase('')
    setProblem(null)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void connect(address, asksForKey ? problem.fingerprint : trusted)
  }

  return (
    <form className="server-form" onSubmit={submit} aria-label={host ? `Change ${host.label}` : 'Add a server'}>
      {suggestions.length > 0 && (
        <div className="server-suggestions">
          <span className="muted">From your SSH config</span>
          {suggestions.map((name) => (
            <button
              key={name}
              type="button"
              className="small"
              disabled={busy}
              onClick={() => {
                changeAddress(name)
                void connect(name, undefined)
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <label htmlFor={`${id}-address`}>Server</label>
      <input
        id={`${id}-address`}
        className="mono"
        value={address}
        onChange={(event) => changeAddress(event.target.value)}
        placeholder="you@server or you@server:2222"
        spellCheck={false}
        disabled={busy}
        autoFocus
      />
      <label htmlFor={`${id}-label`}>Name in Loom</label>
      <input
        id={`${id}-label`}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        placeholder="The server's name"
        disabled={busy}
      />
      <label htmlFor={`${id}-key`}>Key file</label>
      <div className="server-key">
        <input
          id={`${id}-key`}
          className="mono"
          value={identityFile}
          onChange={(event) => setIdentityFile(event.target.value)}
          placeholder="Your usual SSH keys"
          spellCheck={false}
          disabled={busy}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void window.loom.hosts.pickKeyFile().then((path) => path && setIdentityFile(path))}
        >
          Choose…
        </button>
      </div>
      {signIn?.keyFile && (
        <>
          <label htmlFor={`${id}-passphrase`}>Key's passphrase</label>
          <input
            id={`${id}-passphrase`}
            type="password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            autoComplete="off"
            disabled={busy}
            autoFocus
            title={signIn.keyFile}
          />
        </>
      )}
      {signIn?.password && (
        <>
          <label htmlFor={`${id}-password`}>Password for {signIn.user}</label>
          <input
            id={`${id}-password`}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            disabled={busy}
            autoFocus={!signIn.keyFile}
          />
        </>
      )}
      <div className="server-outcome" role="status">
        {problem && !busy && <Problem problem={problem} />}
      </div>
      <div className="row server-actions">
        <button className="primary" type="submit" disabled={busy || !address.trim()}>
          {busy ? 'Connecting…' : asksForKey ? 'Trust and connect' : host ? 'Save and connect' : 'Connect'}
        </button>
        <button className="ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function Problem({ problem }: { problem: ServerProblem }) {
  if (problem.kind === 'sign-in') {
    return (
      <p>
        {problem.message} What you type here is stored encrypted on this computer once it works.
      </p>
    )
  }
  if (problem.kind === 'failed') return <p className="error-text">{problem.message}</p>
  const changed = problem.kind === 'changed-key'
  return (
    <>
      <p className={changed ? 'error-text' : undefined}>
        {problem.message}{' '}
        {changed
          ? 'Trust it only if you know the server was set up again: someone could be posing as it.'
          : 'Check that this is its key before you trust it.'}
      </p>
      <p className="server-fingerprint">{problem.fingerprint}</p>
    </>
  )
}
