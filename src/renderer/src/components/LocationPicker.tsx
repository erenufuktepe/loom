import { useState } from 'react'
import type { CoderStatus, CoderWorkspace, HostConnection } from '@shared/models'
import { pickerTitle, tabKey } from '../state/editors'
import { connectionText, errorText } from '../state/hosts'
import { agentChoice, hostOfWorkspace } from '../state/picker'
import { useLoom } from '../state/store'
import { FolderOpenIcon, PlusIcon, RefreshIcon, RemoteIcon } from './Icons'
import { PageHead } from './Page'
import { RemoteFolderBrowser } from './RemoteFolderBrowser'
import { ServerForm } from './ServerForm'
import { HostDot } from './StatusDot'

type Mode = 'project' | 'root'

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
 * Where a new repo or workspace (a folder of repos) lives: a folder on this computer, picked with the system dialog,
 * or one on a server of yours or a Coder machine, browsed here.
 */
export function LocationPicker({ mode }: { mode: Mode }) {
  const [error, setError] = useState<string | null>(null)
  const picking = useLoom((s) => s.picking)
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
          : 'A workspace is a folder that holds your repos. Every git repo directly inside it shows up, new ones too. A machine can have several.'}
      </p>
      {picking?.status === 'opening' ? (
        <p className="picker-note" role="status">
          Connecting to {picking.host.label}…{' '}
          <button className="link" onClick={leavePicker}>
            Cancel
          </button>
        </p>
      ) : picking ? (
        <RemoteFolderBrowser
          key={picking.host.id}
          host={picking.host}
          initial={picking.listing}
          initialError={picking.error}
          backLabel="all machines"
          onBack={leavePicker}
          onUse={async (path) => {
            const hostId = picking.host.id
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
          <Servers />
          <CoderMachines />
        </>
      )}
    </div>
  )
}

/** Your servers over SSH: choosing one browses its folders, and a new one is added here. */
function Servers() {
  const hosts = useLoom((s) => s.hosts)
  const hostStates = useLoom((s) => s.hostStates)
  const pickOn = useLoom((s) => s.pickOn)
  const [adding, setAdding] = useState(false)
  const [configured, setConfigured] = useState<string[]>([])
  const servers = hosts.filter((host) => host.kind === 'ssh')

  const add = () => {
    setAdding(true)
    // Only a help: without it the server is typed.
    window.loom.hosts.configured().then(setConfigured, () => undefined)
  }

  return (
    <section className="picker-group">
      <h2 className="picker-head">Your servers</h2>
      {servers.length > 0 && (
        <ul className="picker-list">
          {servers.map((server) => {
            const connection = hostStates[server.id]?.connection ?? 'idle'
            return (
              <li key={server.id}>
                <button className="picker-row" onClick={() => void pickOn(server)}>
                  <RemoteIcon />
                  <span className="picker-name">
                    {server.label}
                    {server.label !== server.address && <span className="picker-address">{server.address}</span>}
                  </span>
                  <span className="picker-state">
                    <HostDot connection={connection} />
                    {connectionText(connection) || 'Not connected'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {adding ? (
        <ServerForm
          host={null}
          suggestions={configured.filter((name) => !servers.some((server) => server.address === name))}
          onDone={(server) => {
            setAdding(false)
            void pickOn(server)
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <>
          {servers.length === 0 && <p className="picker-note">Any Linux machine you can reach over SSH.</p>}
          <button className="picker-choose" onClick={add}>
            <PlusIcon />
            Add a server…
          </button>
        </>
      )}
    </section>
  )
}

/** Your Coder workspaces, called machines here: in Loom a workspace is a folder of repos. */
function CoderMachines() {
  const coder = useLoom((s) => s.coder)
  const view = useLoom((s) => s.coderWorkspaces)
  const loadCoderWorkspaces = useLoom((s) => s.loadCoderWorkspaces)
  const workspaces = view.status === 'ready' || view.status === 'loading' ? view.workspaces : undefined

  return (
    <section className="picker-group">
      <h2 className="picker-head">
        Coder machines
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
        <p className="picker-note">Looking for your Coder machines…</p>
      ) : workspaces.length === 0 ? (
        <p className="picker-note">You have no Coder machines.</p>
      ) : (
        <ul className="picker-list">
          {workspaces.map((workspace) => (
            <WorkspaceRow key={workspace.workspace} workspace={workspace} />
          ))}
        </ul>
      )}
    </section>
  )
}

function coderProblem(coder: Exclude<CoderStatus, { state: 'ready' }>): string {
  switch (coder.state) {
    case 'missing':
      return "The Coder CLI isn't installed. Install `coder` and log in to use your Coder machines."
    case 'logged-out':
      return 'Run `coder login <your Coder URL>` in a terminal, then try again.'
    case 'unreachable':
      return `Can't reach Coder. Are you connected to the VPN? ${coder.message}`
  }
}

/**
 * A Coder workspace: choosing a running one browses its folders; a stopped one offers Start. A workspace with several
 * agents asks which one first, so no host is added for the wrong agent.
 */
function WorkspaceRow({ workspace }: { workspace: CoderWorkspace }) {
  const [busy, setBusy] = useState<'opening' | 'starting' | null>(null)
  const [asking, setAsking] = useState<'open' | 'start' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const hosts = useLoom((s) => s.hosts)
  const addPickerHost = useLoom((s) => s.addPickerHost)
  const pickOn = useLoom((s) => s.pickOn)
  const startHost = useLoom((s) => s.startHost)
  const loadCoderWorkspaces = useLoom((s) => s.loadCoderWorkspaces)
  const { status, agents } = workspace

  const open = async (agent: string | null) => {
    setAsking(null)
    setBusy('opening')
    setError(null)
    try {
      await pickOn(await addPickerHost(workspace.workspace, agent))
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
