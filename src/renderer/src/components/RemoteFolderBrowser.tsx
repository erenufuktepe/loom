import { useRef, useState } from 'react'
import type { FolderListing, Host } from '@shared/models'
import { errorText, needsStart } from '../state/hosts'
import { useLoom } from '../state/store'
import { FolderIcon } from './Icons'
import { StoppedBanner } from './StoppedBanner'

interface Props {
  mode: 'project' | 'root'
  host: Host
  /** The workspace's home folder, read when it was chosen; null when that failed with `initialError`. */
  initial: FolderListing | null
  initialError: string | null
  onBack: () => void
  /** The folder was added. */
  onDone: () => void
}

/** A workspace's folders, one level at a time: a breadcrumb of the path, its subfolders, and "Use this folder". */
export function RemoteFolderBrowser({ mode, host, initial, initialError, onBack, onDone }: Props) {
  const [listing, setListing] = useState(initial)
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  // Only the latest folder opened may land, however the answers arrive.
  const request = useRef(0)
  const stopped = useLoom((s) => needsStart(s.hostStates, host.id))
  const addProject = useLoom((s) => s.addProject)
  const linkRoot = useLoom((s) => s.linkRoot)
  const keepPickerHost = useLoom((s) => s.keepPickerHost)

  const open = async (path: string | null) => {
    const id = ++request.current
    setBusy(true)
    setError(null)
    try {
      const next = await window.loom.hosts.browse(host.id, path)
      if (id === request.current) setListing(next)
    } catch (reason) {
      if (id === request.current) setError(errorText(reason))
    } finally {
      if (id === request.current) setBusy(false)
    }
  }

  const use = async (path: string) => {
    setBusy(true)
    setError(null)
    try {
      const target = { hostId: host.id, path }
      if (await (mode === 'project' ? addProject(target) : linkRoot(target))) {
        keepPickerHost(host.id)
        return onDone()
      }
    } catch (reason) {
      setError(errorText(reason))
    }
    setBusy(false)
  }

  return (
    <section className="picker-group folder-browser">
      <h3 className="picker-head">
        <button className="link" onClick={onBack}>
          Coder workspaces
        </button>
        <span className="muted">›</span>
        {host.label}
      </h3>
      <StoppedBanner hostId={host.id} onStarted={() => void open(listing?.path ?? null)} />
      {listing && (
        <>
          <nav className="breadcrumbs folder-path" aria-label="Folder">
            <ol>
              {crumbs(listing.path).map((crumb, i, all) => (
                <li key={crumb.path} className={i === all.length - 1 ? 'leaf' : undefined}>
                  <button className="link" disabled={busy} onClick={() => void open(crumb.path)}>
                    {crumb.name}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <ul className="picker-list folder-list">
            {listing.parent && (
              <li>
                <button className="picker-row" disabled={busy} onClick={() => void open(listing.parent)}>
                  <FolderIcon />
                  <span className="picker-name">..</span>
                </button>
              </li>
            )}
            {listing.folders.map((name) => (
              <li key={name}>
                <button className="picker-row" disabled={busy} onClick={() => void open(childPath(listing.path, name))}>
                  <FolderIcon />
                  <span className="picker-name">{name}</span>
                </button>
              </li>
            ))}
            {listing.folders.length === 0 && <li className="hint muted">No folders here.</li>}
          </ul>
        </>
      )}
      {error && !stopped && <p className="hint error-text">{error}</p>}
      <div className="row">
        <button className="primary" disabled={!listing || busy || stopped} onClick={() => listing && void use(listing.path)}>
          Use this folder
        </button>
        {listing && <span className="muted folder-chosen">{listing.path}</span>}
      </div>
    </section>
  )
}

/** Workspace paths are POSIX; the dev stand-in for a workspace (`LOOM_FAKE_CODER_ROOT`) can use Windows ones. */
function separatorOf(path: string): string {
  return path.includes('/') || !path.includes('\\') ? '/' : '\\'
}

function childPath(parent: string, name: string): string {
  const sep = separatorOf(parent)
  return parent.endsWith(sep) ? `${parent}${name}` : `${parent}${sep}${name}`
}

/** Each folder on the way to `path`, with the path that opens it; `/` first for an absolute POSIX path. */
function crumbs(path: string): { name: string; path: string }[] {
  const sep = separatorOf(path)
  const all = path.startsWith('/') ? [{ name: '/', path: '/' }] : []
  for (const match of path.matchAll(/[^\\/]+/g)) {
    const end = match.index + match[0].length
    // `C:` alone means the drive's current folder; its root is `C:\`.
    const prefix = path.slice(0, end) + (match[0].endsWith(':') ? sep : '')
    all.push({ name: match[0], path: prefix })
  }
  return all
}
