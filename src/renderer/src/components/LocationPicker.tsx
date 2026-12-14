import { useState } from 'react'
import type { CoderStatus, CoderWorkspace, FolderListing, Host, HostConnection } from '@shared/models'
import { pickerTitle, tabKey } from '../state/editors'
import { errorText } from '../state/hosts'
import { useLoom } from '../state/store'
import { DesktopIcon, RefreshIcon, RemoteIcon } from './Icons'
import { RemoteFolderBrowser } from './RemoteFolderBrowser'
import { HostDot } from './StatusDot'

type Mode = 'project' | 'root'

/** The workspace being browsed, with its first listing (or why it couldn't be read). */
interface Browsing {
  host: Host
  listing: FolderListing | null
  error: string | null
}

const WORKSPACE_DOT: Record<CoderWorkspace['status'], HostConnection> = {
  running: 'connected',
  starting: 'starting',
  stopping: 'starting',
  stopped: 'stopped',
  failed: 'unreachable',
  other: 'idle',
}

const WORKSPACE_TEXT: Record<CoderWorkspace['status'], string> = {
  running: 'Running',
  starting: 'Starting…',
  stopping: 'Stopping…',
  stopped: 'Stopped',
  failed: 'Failed',
  other: 'Unknown state',
}

/**
 * Where a new project (or linked folder of repos) lives: a folder on this computer, picked with the system dialog,
 * or a folder in one of your Coder workspaces, browsed here.
 */
export function LocationPicker({ mode }: { mode: Mode }) {
  const [browsing, setBrowsing] = useState<Browsing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const addProject = useLoom((s) => s.addProject)
  const linkRoot = useLoom((s) => s.linkRoot)
  const closeTab = useLoom((s) => s.closeTab)
  const close = () => closeTab(tabKey({ kind: 'location-picker', mode }))

  const pickLocal = async () => {
    setError(null)
    try {
      if (await (mode === 'project' ? addProject() : linkRoot())) close()
    } catch (reason) {
      setError(errorText(reason))
    }
  }

  return (
    <div className="new-job location-picker">
      <h2>{pickerTitle(mode)}</h2>
      <p className="hint muted">
        {mode === 'project'
          ? 'Pick the folder of one git repo.'
          : 'Pick the folder that holds your repos: each git repo directly inside it becomes a project, and new ones show up as you add them.'}
      </p>
      {browsing ? (
        <RemoteFolderBrowser
          key={browsing.host.id}
          mode={mode}
          host={browsing.host}
          initial={browsing.listing}
          initialError={browsing.error}
          onBack={() => setBrowsing(null)}
          onDone={close}
        />
      ) : (
        <>
          <section className="picker-group">
            <h3 className="picker-head">This computer</h3>
            <button className="picker-row" onClick={() => void pickLocal()}>
              <DesktopIcon />
              <span className="picker-name">Choose a folder…</span>
            </button>
            {error && <p className="hint error-text">{error}</p>}
          </section>
          <CoderWorkspaces onBrowse={setBrowsing} />
        </>
      )}
    </div>
  )
}

function CoderWorkspaces({ onBrowse }: { onBrowse: (browsing: Browsing) => void }) {
  const coder = useLoom((s) => s.coder)
  const view = useLoom((s) => s.coderWorkspaces)
  const loadCoderWorkspaces = useLoom((s) => s.loadCoderWorkspaces)
  const workspaces = view.status === 'ready' || view.status === 'loading' ? view.workspaces : undefined

  return (
    <section className="picker-group">
      <h3 className="picker-head">
        Coder workspaces
        <button
          className="icon-button"
          title="Look again"
          disabled={view.status === 'loading'}
          onClick={() => void loadCoderWorkspaces()}
        >
          <span className={view.status === 'loading' ? 'spin' : undefined}>
            <RefreshIcon size={14} />
          </span>
        </button>
      </h3>
      {view.status === 'error' ? (
        <p className="hint error-text">{view.message}</p>
      ) : coder && coder.state !== 'ready' ? (
        <p className="hint muted">{coderProblem(coder)}</p>
      ) : !workspaces ? (
        <p className="hint muted">Looking for your workspaces…</p>
      ) : workspaces.length === 0 ? (
        <p className="hint muted">You have no Coder workspaces.</p>
      ) : (
        <ul className="picker-list">
          {workspaces.map((workspace) => (
            <WorkspaceRow key={workspace.workspace} workspace={workspace} onBrowse={onBrowse} />
          ))}
        </ul>
      )}
    </section>
  )
}

function coderProblem(coder: Exclude<CoderStatus, { state: 'ready' }>): string {
  switch (coder.state) {
    case 'missing':
      return "The Coder CLI isn't installed. Install `coder` and log in to add folders from a workspace."
    case 'logged-out':
      return 'Run `coder login <your Coder URL>` in a terminal, then try again.'
    case 'unreachable':
      return `Can't reach Coder. Are you connected to the VPN? ${coder.message}`
  }
}

/** A workspace: choosing a running one browses its folders (asking which agent when it has several); a stopped one offers Start. */
function WorkspaceRow({ workspace, onBrowse }: { workspace: CoderWorkspace; onBrowse: (browsing: Browsing) => void }) {
  const [busy, setBusy] = useState<'opening' | 'starting' | null>(null)
  const [askAgent, setAskAgent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hosts = useLoom((s) => s.hosts)
  const addHost = useLoom((s) => s.addHost)
  const startHost = useLoom((s) => s.startHost)
  const loadCoderWorkspaces = useLoom((s) => s.loadCoderWorkspaces)
  const { status, agents } = workspace

  const open = async (agent: string | null) => {
    setBusy('opening')
    setError(null)
    try {
      const host = await addHost(workspace.workspace, agent)
      try {
        onBrowse({ host, listing: await window.loom.hosts.browse(host.id, null), error: null })
      } catch (reason) {
        // The browser shows the Start banner when the workspace turned out to be stopped.
        onBrowse({ host, listing: null, error: errorText(reason) })
      }
    } catch (reason) {
      setError(errorText(reason))
      setBusy(null)
    }
  }

  const start = async () => {
    setBusy('starting')
    setError(null)
    try {
      // Starting is per workspace, so any host of it will do; a new one has no agent until one is chosen.
      const host = hosts.find((known) => known.workspace === workspace.workspace) ?? (await addHost(workspace.workspace, null))
      await startHost(host.id)
      await loadCoderWorkspaces()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(null)
    }
  }

  const choose = () => {
    if (agents.length > 1) setAskAgent(!askAgent)
    else void open(null)
  }

  return (
    <li className="picker-item">
      <div className="picker-row-wrap">
        <button className="picker-row" disabled={status !== 'running' || busy !== null} onClick={choose}>
          <RemoteIcon />
          <span className="picker-name">{workspace.workspace}</span>
          <HostDot connection={WORKSPACE_DOT[status]} />
          <span className="picker-state">{busy === 'opening' ? 'Opening…' : busy === 'starting' ? 'Starting…' : WORKSPACE_TEXT[status]}</span>
        </button>
        {status === 'stopped' && (
          <button className="small" disabled={busy !== null} onClick={() => void start()}>
            Start
          </button>
        )}
      </div>
      {askAgent && status === 'running' && (
        <div className="picker-agents">
          <span className="muted">Which agent?</span>
          {agents.map((agent) => (
            <button key={agent} className="small" disabled={busy !== null} onClick={() => void open(agent)}>
              {agent}
            </button>
          ))}
        </div>
      )}
      {error && <p className="hint error-text">{error}</p>}
    </li>
  )
}
