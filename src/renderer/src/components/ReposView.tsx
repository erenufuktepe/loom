import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import type { Project } from '@shared/models'
import { errorText } from '../state/hosts'
import {
  jobCounts,
  kerberosTool,
  kubeTool,
  machineSections,
  machineState,
  readable,
  repoGroups,
  type JobCount,
  type MachineSection,
  type RepoGroup,
  type ToolLabel,
} from '../state/repos'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { useNow } from '../state/useNow'
import { BranchIcon, ChevronIcon, CloseIcon, RefreshIcon } from './Icons'
import { KerberosRow } from './KerberosRow'
import { KubeSection } from './KubeSection'
import { OutsideSessions } from './OutsideSessions'
import { EmptyState, PageHead } from './Page'
import { MenuItem, MoreMenu } from './Menu'
import { ServerForm } from './ServerForm'
import { HostDot } from './StatusDot'

/** Your repos by machine and workspace, with their branch, uncommitted files and jobs; each machine's tools under them. */
export function ReposView() {
  const projects = useLoom((s) => s.projects)
  const roots = useLoom((s) => s.roots)
  const hosts = useLoom((s) => s.hosts)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const refreshRepos = useLoom((s) => s.refreshRepos)
  const jobs = useLoom((s) => s.jobs)
  const counts = useMemo(() => jobCounts(Object.values(jobs)), [jobs])
  const sections = machineSections(projects, roots, hosts)
  const none = projects.length === 0 && roots.length === 0 && hosts.length === 0
  const add = (
    <>
      <button onClick={() => showLocationPicker('project')}>Add a repo</button>
      <button className={none ? 'primary' : undefined} onClick={() => showLocationPicker('root')}>
        Add a workspace
      </button>
    </>
  )

  return (
    <section className="repos">
      <PageHead title="Repos">
        {!none && (
          <>
            <button
              className="icon-button"
              onClick={refreshRepos}
              title="Read branches and changes again"
              aria-label="Read branches and changes again"
            >
              <RefreshIcon />
            </button>
            {add}
          </>
        )}
      </PageHead>
      {none && (
        <EmptyState title="No repos yet" action={add}>
          A workspace is a folder that holds your repos, on this computer or a server. Each repo in it shows up here, new
          ones too. Or add a single repo.
        </EmptyState>
      )}
      {sections.map((section) => (
        <Machine key={section.hostId ?? 'local'} section={section} counts={counts} bare={none} />
      ))}
    </section>
  )
}

/** `bare`: nothing added yet, so only the machine's tools show. */
function Machine({ section, counts, bare }: { section: MachineSection; counts: Map<string, JobCount>; bare: boolean }) {
  const hostStates = useLoom((s) => s.hostStates)
  const startHost = useLoom((s) => s.startHost)
  const removeHost = useLoom((s) => s.removeHost)
  const host = useLoom((s) => s.hosts.find((known) => known.id === section.hostId) ?? null)
  const message = useLoom((s) => (section.hostId ? s.hostStates[section.hostId]?.message : null))
  const linkRoot = useLoom((s) => s.linkRoot)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { hostId, name } = section
  const connection = hostId === null ? 'connected' : (hostStates[hostId]?.connection ?? 'idle')
  const stopped = connection === 'stopped'
  const groups = repoGroups(section)
  const run = (action: () => Promise<unknown>) => {
    setError(null)
    action().catch((reason: unknown) => setError(errorText(reason)))
  }

  return (
    <section className="repos-machine" aria-label={name}>
      {!bare && (
        <header className="repos-machine-head">
          <HostDot connection={connection} />
          <h2>{name}</h2>
          <span className="muted">{machineState(section, hostStates)}</span>
          <span className="spacer" />
          {stopped && hostId && (
            <button className="primary" onClick={() => void startHost(hostId)}>
              Start
            </button>
          )}
          {connection === 'unreachable' && hostId && (
            <button onClick={() => run(() => window.loom.hosts.reconnect(hostId))}>Try again</button>
          )}
          <MoreMenu label={`More for ${name}`}>
            <MenuItem onPick={() => (host ? showLocationPicker('root', host) : run(() => linkRoot()))}>Add a workspace here</MenuItem>
            {host?.kind === 'ssh' && <MenuItem onPick={() => setChanging(true)}>Change server…</MenuItem>}
            {hostId && (
              <MenuItem
                confirm="Click again to remove"
                title="Remove this machine from Loom (remove its workspaces and repos first)"
                onPick={() => run(() => removeHost(hostId))}
              >
                Remove machine
              </MenuItem>
            )}
          </MoreMenu>
        </header>
      )}
      {changing && host && (
        <div className="repos-server">
          <ServerForm host={host} onDone={() => setChanging(false)} onCancel={() => setChanging(false)} />
        </div>
      )}
      {connection === 'unreachable' && message && !changing && <p className="repos-note">{message}</p>}
      {error && (
        <p className="repos-note error-text" role="alert">
          {error}
        </p>
      )}
      {stopped && <p className="repos-note">Stopped. Loom never starts a Coder machine without you.</p>}
      {!bare && groups.length === 0 && !stopped && <p className="repos-note">No workspaces here yet.</p>}
      {groups.map((group) => (
        <Workspace
          key={group.root?.id ?? 'alone'}
          group={group}
          titled={groups.length > 1}
          counts={counts}
          readable={readable(hostId, hostStates)}
        />
      ))}
      <Tools hostId={hostId} />
    </section>
  )
}

/** A workspace and its repos, or the repos added one by one (`titled` when there are workspaces beside them). */
function Workspace(props: { group: RepoGroup; titled: boolean; counts: Map<string, JobCount>; readable: boolean }) {
  const { root, projects } = props.group
  const showHiddenProjects = useLoom((s) => s.showHiddenProjects)
  const unlinkRoot = useLoom((s) => s.unlinkRoot)
  return (
    <div className="repos-folder">
      {root ? (
        <div className="repos-folder-head">
          <h3>{root.name}</h3>
          <span className="repos-path" title={root.path}>
            {root.path}
          </span>
          <span className="spacer" />
          {root.hiddenCount > 0 && (
            <button className="link" onClick={() => void showHiddenProjects(root.id)}>
              Show {root.hiddenCount} hidden
            </button>
          )}
          <MoreMenu label={`More for ${root.name}`}>
            <MenuItem
              confirm="Click again to remove"
              title="Stop showing its repos in Loom (ones with jobs stay; nothing is deleted)"
              onPick={() => void unlinkRoot(root.id)}
            >
              Remove workspace
            </MenuItem>
          </MoreMenu>
        </div>
      ) : (
        props.titled && <div className="repos-folder-head">Added one by one</div>
      )}
      {projects.length === 0 && <p className="repos-note">No repos in this workspace{root?.hiddenCount ? ' but the hidden ones' : ''}.</p>}
      <ul className="repos-list">
        {projects.map((project) => (
          <RepoRow key={project.id} project={project} count={props.counts.get(project.id)} readable={props.readable} />
        ))}
      </ul>
    </div>
  )
}

/** The whole row opens the repo's latest chat; starting something new shows on hover and focus, the rest is in its menu. */
function RepoRow({ project, count, readable }: { project: Project; count: JobCount | undefined; readable: boolean }) {
  const repo = useLoom((s) => s.repos[project.id])
  const openProjectChat = useLoom((s) => s.openProjectChat)
  const newChat = useLoom((s) => s.newChat)
  const showNewJob = useLoom((s) => s.showNewJob)
  const showFiles = useLoom((s) => s.showFiles)
  const showHistory = useLoom((s) => s.showHistory)
  const removeProject = useLoom((s) => s.removeProject)
  const loadOutsideSessions = useLoom((s) => s.loadOutsideSessions)
  const [outside, setOutside] = useState(false)
  const jobs = count?.jobs ?? 0
  const working = count?.working ?? 0
  const linked = project.rootId !== null
  const info = repo?.status === 'ready' ? repo.repo : undefined
  const failed = repo?.status === 'ready' && repo.failed === true

  return (
    <li style={{ '--repo': projectColour(project.id) } as CSSProperties}>
      <div className="repos-row">
        <span className="repos-swatch" aria-hidden />
        <button
          className="repos-name"
          onClick={() => openProjectChat(project.id)}
          title={`${project.path}\n${jobs > 0 ? 'Opens its latest chat' : 'Starts a chat'}`}
        >
          {project.name}
        </button>
        <span className="repos-branch">
          {readable && repo?.status === 'loading' && <span className="muted">…</span>}
          {readable && info === null && <span className="muted">{failed ? "can't be read" : 'not a git repo'}</span>}
          {readable && info && (
            <>
              <BranchIcon size={13} />
              <span className="repos-path" title={info.branch ?? undefined}>
                {info.branch ?? 'detached'}
              </span>
            </>
          )}
        </span>
        <span className="repos-dirty">{readable && info && info.changed > 0 && `${info.changed} changed`}</span>
        <span className="repos-jobs">
          {working > 0 ? <span className="repos-working">{working} working</span> : jobs > 0 && `${jobs} ${jobs === 1 ? 'job' : 'jobs'}`}
        </span>
        <span className="repos-actions">
          <button className="small" onClick={() => showFiles(project.id)} title="Browse and edit its files">
            Files
          </button>
          <button className="small" onClick={() => newChat(project.id)}>
            New chat
          </button>
          <button className="small" onClick={() => showNewJob(project.id)}>
            New job
          </button>
        </span>
        <MoreMenu label={`More for ${project.name}`}>
          <MenuItem onPick={() => showHistory(project.id)}>
            All its chats
          </MenuItem>
          <MenuItem
            onPick={() => {
              setOutside(true)
              void loadOutsideSessions(project.id)
            }}
          >
            Chats from a terminal or IDE
          </MenuItem>
          <MenuItem
            confirm={linked ? undefined : 'Click again to remove'}
            disabled={working > 0}
            title={
              working > 0
                ? 'A job here is still working; stop it or let it finish first'
                : linked
                  ? 'Its jobs are kept; Show hidden brings it back'
                  : 'Remove this repo from Loom'
            }
            onPick={() => void removeProject(project.id)}
          >
            {linked ? 'Hide repo' : 'Remove repo'}
          </MenuItem>
        </MoreMenu>
      </div>
      {outside && (
        <div className="repos-outside">
          <div className="repos-outside-head">
            <h3>Started in a terminal or IDE</h3>
            <button className="icon-button" onClick={() => setOutside(false)} title="Close" aria-label="Close this list">
              <CloseIcon size={14} />
            </button>
          </div>
          <OutsideSessions projectId={project.id} />
        </div>
      )}
    </li>
  )
}

/** Kerberos and kubeconfigs, folded to a line each unless one needs you. */
function Tools({ hostId }: { hostId: string | null }) {
  const kerberos = useLoom((s) => s.kerberos[hostId ?? 'local'])
  const kube = useLoom((s) => s.kube[hostId ?? 'local'])
  const now = useNow(true, 30_000)
  if (!kerberos && !kube) return null
  return (
    <div className="repos-tools">
      {kerberos && (
        <Tool name="Kerberos" label={kerberosTool(kerberos, now)}>
          <KerberosRow hostId={hostId} />
        </Tool>
      )}
      {kube && (
        <Tool name="Kubeconfigs" label={kubeTool(kube)}>
          <KubeSection hostId={hostId} />
        </Tool>
      )}
    </div>
  )
}

function Tool({ name, label, children }: { name: string; label: ToolLabel; children: ReactNode }) {
  // Null until you open or fold it: until then it follows what the machine says.
  const [picked, setPicked] = useState<boolean | null>(null)
  const open = picked ?? label.attention
  return (
    <div className="repos-tool">
      <button className="repos-tool-head" aria-expanded={open} onClick={() => setPicked(!open)}>
        <ChevronIcon open={open} size={14} />
        {name}
        <span className={`kerberos-state tone-${label.tone}`}>{label.text}</span>
      </button>
      {open && <div className="repos-tool-body">{children}</div>}
    </div>
  )
}
