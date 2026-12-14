import { useMemo, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { CompareScope, FileChange } from '@shared/models'
import { compareKey, STATUS_LETTER } from '../state/compare'
import { tabKey } from '../state/editors'
import { buildTree, type TreeNode } from '../state/fileTree'
import { needsStart } from '../state/hosts'
import { scopeHostId, useLoom, workScope } from '../state/store'
import { ChevronIcon } from './Icons'
import { FileIcon } from './FileIcon'
import { StoppedBanner } from './StoppedBanner'

/** The folder of the chosen job or project as a tree; files with changes carry their colour and letter, like VS Code. */
export function ExplorerView() {
  const scope = useLoom(useShallow(workScope))
  if (!scope) return <ProjectChooser />
  return <Explorer key={compareKey(scope)} scope={scope} />
}

function Explorer({ scope }: { scope: CompareScope }) {
  const key = compareKey(scope)
  const view = useLoom((s) => s.files[key])
  const changes = useLoom((s) => s.changes[key])
  const hostId = useLoom((s) => scopeHostId(s, scope))
  const stopped = useLoom((s) => needsStart(s.hostStates, hostId))
  const loadFiles = useLoom((s) => s.loadFiles)
  const loadChanges = useLoom((s) => s.loadChanges)
  const list = view?.status === 'error' ? undefined : view?.list
  const tree = useMemo(() => buildTree(list?.files ?? []), [list])
  const marks = useMemo(() => {
    const files = changes?.status === 'error' ? [] : (changes?.files ?? [])
    return new Map(files.map((file) => [file.path, file.status]))
  }, [changes])
  // Folders holding a change get the change's colour too.
  const changedFolders = useMemo(() => {
    const folders = new Set<string>()
    for (const path of marks.keys()) {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'))
    }
    return folders
  }, [marks])

  const banner = (
    <StoppedBanner
      hostId={hostId}
      onStarted={() => {
        void loadFiles(scope)
        void loadChanges(scope)
      }}
    />
  )
  // On a stopped workspace the banner says why the files can't be read.
  if (view?.status === 'error') return stopped ? banner : <p className="side-note error-text">{view.message}</p>
  if (!list) return stopped ? banner : <p className="side-note">Reading files…</p>
  return (
    <>
      {banner}
      <div className="side-scroll tree" role="tree">
        {list.truncated && <p className="side-note">Showing the first {list.files.length} files.</p>}
        <ul>
          {tree.map((node) => (
            <TreeRow key={node.path} scope={scope} node={node} depth={0} marks={marks} changedFolders={changedFolders} />
          ))}
        </ul>
      </div>
    </>
  )
}

interface RowProps {
  scope: CompareScope
  node: TreeNode
  depth: number
  marks: Map<string, FileChange['status']>
  changedFolders: Set<string>
}

function TreeRow({ scope, node, depth, marks, changedFolders }: RowProps) {
  const [expanded, setExpanded] = useState(false)
  const openFile = useLoom((s) => s.openFile)
  const active = useLoom((s) => s.activeTab === tabKey({ kind: 'file', scope, path: node.path, preview: false }))
  const indent = { paddingLeft: 8 + depth * 8 }
  if (node.children) {
    return (
      <li role="treeitem" aria-expanded={expanded}>
        <button
          className={changedFolders.has(node.path) ? 'tree-row folder changed' : 'tree-row folder'}
          style={indent}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronIcon open={expanded} />
          <span className="tree-name">{node.name}</span>
          {changedFolders.has(node.path) && <span className="tree-dot" aria-hidden />}
        </button>
        {expanded && (
          <ul className="tree-children" style={{ '--guide': `${indent.paddingLeft + 7}px` } as CSSProperties}>
            {node.children.map((child) => (
              <TreeRow key={child.path} scope={scope} node={child} depth={depth + 1} marks={marks} changedFolders={changedFolders} />
            ))}
          </ul>
        )}
      </li>
    )
  }
  const mark = marks.get(node.path)
  return (
    <li role="treeitem">
      <button
        className={['tree-row', 'file', active ? 'on' : '', mark ? `status-${mark}` : ''].join(' ')}
        // Lines up with folder names, past the chevron.
        style={{ paddingLeft: indent.paddingLeft + 20 }}
        onClick={() => void openFile(scope, node.path)}
        onDoubleClick={() => void openFile(scope, node.path, true)}
        title={node.path}
      >
        <FileIcon path={node.path} />
        <span className="tree-name">{node.name}</span>
        {mark && <span className="file-status">{STATUS_LETTER[mark]}</span>}
      </button>
    </li>
  )
}

/** With nothing chosen yet, the Explorer offers the projects to open, like VS Code's "Open Folder". */
function ProjectChooser() {
  const projects = useLoom((s) => s.projects)
  const selectProject = useLoom((s) => s.selectProject)
  if (projects.length === 0) return <p className="side-note">Add a project to see its files.</p>
  return (
    <div className="side-scroll">
      <p className="side-note">Choose a project to see its files.</p>
      <ul className="project-chooser">
        {projects.map((project) => (
          <li key={project.id}>
            <button className="tree-row" style={{ paddingLeft: 20 }} onClick={() => selectProject(project.id)} title={project.path}>
              <span className="tree-name">{project.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
