import { useRef, type CSSProperties } from 'react'
import type { CompareScope } from '@shared/models'
import { compareKey } from '../state/compare'
import { filesKey } from '../state/editors'
import { hostLabel } from '../state/hosts'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { FileList } from './FileList'
import { FilePane } from './FilePane'
import { BranchIcon, RefreshIcon } from './Icons'
import { NoList } from './NoList'
import { StoppedBanner } from './StoppedBanner'

/** A repo's own files, to look through and edit by hand without a job. */
export function FilesView({ projectId }: { projectId: string }) {
  const project = useLoom((s) => s.projects.find((p) => p.id === projectId))
  const scope: CompareScope = { kind: 'project', id: projectId }
  const files = useLoom((s) => s.files[compareKey(scope)])
  const changes = useLoom((s) => s.changes[compareKey(scope)])
  const path = useLoom((s) => s.openFiles[filesKey(projectId)]?.path ?? null)
  const openRepoFile = useLoom((s) => s.openRepoFile)
  const showFiles = useLoom((s) => s.showFiles)
  // Opening the tab is asking for a file, unless one is open already.
  const wantsFilterRef = useRef(path === null)
  if (!project) return <div className="empty">This repo is no longer in Loom.</div>

  const listing = files?.status === 'error' ? undefined : files?.list
  const refresh = () => showFiles(projectId)
  return (
    <section className="job-workspace">
      <FilesHead projectId={projectId} name={project.name} hostId={project.hostId} refreshing={files?.status === 'loading'} onRefresh={refresh} />
      <StoppedBanner hostId={project.hostId} />
      <div className="files-body">
        <div className="work-body">
          {listing ? (
            <FileList
              listing={listing}
              changes={changes?.status === 'error' ? undefined : changes?.files}
              selected={path}
              wantsFocusRef={wantsFilterRef}
              onOpen={(file) => void openRepoFile(projectId, file)}
            />
          ) : (
            <NoList scope={scope} what="files" error={files?.status === 'error' ? files.message : null} onRetry={refresh} />
          )}
          {path !== null && (
            <div className="work-view">
              <FilePane fileKey={filesKey(projectId)} path={path} />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

interface HeadProps {
  projectId: string
  name: string
  hostId: string | null
  refreshing: boolean
  onRefresh: () => void
}

/** Which checkout you're editing: the repo, its machine and the branch it's on. */
function FilesHead({ projectId, name, hostId, refreshing, onRefresh }: HeadProps) {
  const hosts = useLoom((s) => s.hosts)
  const branch = useLoom((s) => {
    const view = s.repos[projectId]
    return view?.status === 'ready' && view.repo ? (view.repo.branch ?? 'detached') : null
  })
  const newChat = useLoom((s) => s.newChat)
  return (
    <header className="workspace-head files-head">
      <div className="workspace-titles">
        <h1>
          <span className="workspace-repo" style={{ '--repo': projectColour(projectId) } as CSSProperties}>
            {name}
          </span>{' '}
          files
        </h1>
        <div className="workspace-meta">
          <span>{hostId ? hostLabel(hosts, hostId) : 'This computer'}</span>
          {branch && (
            <span className="files-branch" title="The branch this checkout is on">
              <BranchIcon size={13} />
              {branch}
            </span>
          )}
        </div>
      </div>
      <button onClick={() => newChat(projectId)}>New chat</button>
      <button
        className="icon-button"
        onClick={onRefresh}
        title="Read the files again"
        aria-label="Read the files again"
        aria-busy={refreshing}
      >
        <RefreshIcon size={14} />
      </button>
    </header>
  )
}
