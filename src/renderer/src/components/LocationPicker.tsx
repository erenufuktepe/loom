import { useState } from 'react'
import type { CoderStatus, CoderWorkspace, FolderListing, Host, HostConnection } from '@shared/models'
import { pickerTitle, tabKey } from '../state/editors'
import { errorText } from '../state/hosts'
import { agentChoice, hostOfWorkspace } from '../state/picker'
import { useLoom } from '../state/store'
import { FolderOpenIcon, RefreshIcon, RemoteIcon } from './Icons'
import { PageHead } from './Page'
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
  const leavePicker = useLoom((s) => s.leavePicker)
  const keepPickerHost = useLoom((s) => s.keepPickerHost)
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
    <div className="location-picker">
      <PageHead title={pickerTitle(mode)} />
      <p className="picker-intro">
        {mode === 'project'
          ? 'Pick the folder of one git repo.'
          : 'Pick the folder that holds your repos. Every git repo directly inside it shows up, new ones too.'}
      </p>
      {browsing ? (
        <RemoteFolderBrowser
          key={browsing.host.id}
          host={browsing.host}
          initial={browsing.listing}
          initialError={browsing.error}
          onBack={() => {
            leavePicker()
            setBrowsing(null)
          }}
          onUse={async (path) => {
            const hostId = browsing.host.id
            const added = await (mode === 'project' ? addProject({ hostId, path }) : linkRoot({ hostId, path }))
            if (added) keepPickerHost(hostId)
            return added
          }}
          onDone={close}
        />
      ) : (
        <>
          <section className="picker-group">
            <h2 className="picker-head">This computer</h2>
            <button className="primary picker-choose" onClick={() => void pickLocal()}>
              <FolderOpenIcon />
              Choose a folder…
            </button>
            {error && <p className="picker-note error-text">{error}</p>}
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
      <h2 className="picker-head">
        Coder workspaces
        <button
          className="icon-button"
          title="Look again"
          aria-label="Look again"
          disabled={view.status === 'loading'}
          onClick={() => void loadCoderWorkspaces()}
        >
          <span className={view.status === 'loading' ? 'spin' : undefined}>
            <RefreshIcon size={14} />
          </span>
        </button>
      </h2>
      {view.status === 'error' ? (
        <p className="picker-note error-text">{view.message}</p>
      ) : coder && coder.state !== 'ready' ? (
        <p className="picker-note">{coderProblem(coder)}</p>
      ) : !workspaces ? (
        <p className="picker-note">Looking for your workspaces…</p>
      ) : workspaces.length === 0 ? (
        <p className="picker-note">You have no Coder workspaces.</p>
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

/**
 * A workspace: choosing a running one browses its folders; a stopped one offers Start. A workspace with several
 * agents asks which one first, so no host is added for the wrong agent.
 */
function WorkspaceRow({ workspace, onBrowse }: { workspace: CoderWorkspace; onBrowse: (browsing: Browsing) => void }) {
  const [busy, setBusy] = useState<'opening' | 'starting' | null>(null)
  const [asking, setAsking] = useState<'open' | 'start' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const hosts = useLoom((s) => s.hosts)
  const addPickerHost = useLoom((s) => s.addPickerHost)
  const startHost = useLoom((s) => s.startHost)
  const loadCoderWorkspaces = useLoom((s) => s.loadCoderWorkspaces)
  const { status, agents } = workspace

  const open = async (agent: string | null) => {
    setAsking(null)
    setBusy('opening')
    setError(null)
    try {
      const host = await addPickerHost(workspace.workspace, agent)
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

  const start = async (agent: string | null) => {
    setAsking(null)
    setBusy('starting')
    setError(null)
    try {
      // Starting is per workspace, so a host Loom already has for it will do.
      const host = hostOfWorkspace(hosts, workspace.workspace) ?? (await addPickerHost(workspace.workspace, agent))
      await startHost(host.id)
      await loadCoderWorkspaces()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(null)
    }
  }

  const run = (action: 'open' | 'start') => {
    const needsHost = action === 'open' || !hostOfWorkspace(hosts, workspace.workspace)
    const choice = agentChoice(workspace)
    if (needsHost && choice.ask) return setAsking(asking === action ? null : action)
    void (action === 'open' ? open(null) : start(null))
  }

  return (
    <li className="picker-item">
      <div className="picker-row-wrap">
        <button className="picker-row" disabled={status !== 'running' || busy !== null} onClick={() => run('open')}>
          <RemoteIcon />
          <span className="picker-name">{workspace.workspace}</span>
          <span className="picker-state">
            <HostDot connection={WORKSPACE_DOT[status]} />
            {busy === 'opening' ? 'Opening…' : busy === 'starting' ? 'Starting…' : WORKSPACE_TEXT[status]}
          </span>
        </button>
        {status === 'stopped' && (
          <button className="small" disabled={busy !== null} onClick={() => run('start')}>
            Start
          </button>
        )}
      </div>
      {asking && (
        <div className="picker-agents">
          <span className="muted">Which agent?</span>
          {agents.map((agent) => (
            <button
              key={agent}
              className="small"
              disabled={busy !== null}
              onClick={() => void (asking === 'open' ? open(agent) : start(agent))}
            >
              {agent}
            </button>
          ))}
        </div>
      )}
      {error && <p className="picker-note error-text">{error}</p>}
    </li>
  )
}
