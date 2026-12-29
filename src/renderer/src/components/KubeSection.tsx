import { useState, type FormEvent } from 'react'
import type { FolderListing, KubeFile, KubeFolder, KubeSaveMode } from '@shared/models'
import { errorText } from '../state/hosts'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { ConfirmButton } from './ConfirmButton'
import { RemoteFolderBrowser } from './RemoteFolderBrowser'

interface Draft {
  folder: string
  name: string
  text: string
  mode: KubeSaveMode
  /** Updating this existing file (its name is fixed). */
  updating: boolean
}

interface Browsing {
  listing: FolderListing | null
  error: string | null
}

const MODE_TEXT: Record<Exclude<KubeSaveMode, 'new'>, string> = {
  merge: 'Merge: add its clusters, contexts and users, replacing ones with the same name',
  replace: 'Replace the whole file',
}

/**
 * Kubeconfigs on one machine, in folders you pick: their contexts (never credentials), and adding or updating a file.
 * What you paste goes to main once, is written readable by you only and never reaches Claude.
 */
export function KubeSection({ hostId }: { hostId: string | null }) {
  const folders = useLoom((s) => s.kube[hostId ?? 'local'])
  const host = useLoom((s) => (hostId ? s.hosts.find((candidate) => candidate.id === hostId) : undefined))
  const addKubeFolder = useLoom((s) => s.addKubeFolder)
  const removeKubeFolder = useLoom((s) => s.removeKubeFolder)
  const saveKube = useLoom((s) => s.saveKube)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [browsing, setBrowsing] = useState<Browsing | null>(null)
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

  const addFolder = async () => {
    if (hostId === null) return void run(() => addKubeFolder(null, null))
    setError(null)
    try {
      setBrowsing({ listing: await window.loom.hosts.browse(hostId, null, true), error: null })
    } catch (reason) {
      setBrowsing({ listing: null, error: errorText(reason) })
    }
  }

  const fromFile = () =>
    run(async () => {
      const file = await window.loom.kube.localFile()
      if (file) setDraft((current) => current && { ...current, text: file.text, name: current.name || file.name })
    })

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!draft) return
    const { folder, name, text, mode } = draft
    if (await run(() => saveKube(hostId, { folder, name, text, mode }))) setDraft(null)
  }

  if (!folders) return null
  if (browsing && host) {
    return (
      <div className="repos-kube">
        <RemoteFolderBrowser
          host={host}
          initial={browsing.listing}
          initialError={browsing.error}
          backLabel="Kubeconfigs"
          showHidden
          onBack={() => setBrowsing(null)}
          onUse={async (path) => {
            await addKubeFolder(hostId, path)
            return true
          }}
          onDone={() => setBrowsing(null)}
        />
      </div>
    )
  }

  return (
    <div className="repos-kube">
      <div className="repos-kube-head">
        {folders.length === 0 && <span className="muted">Pick a folder that holds kubeconfigs, like ~/.kube.</span>}
        <span className="spacer" />
        {folders.length > 0 && !draft && (
          <button
            className="ghost small"
            onClick={() => setDraft({ folder: folders[0]!.path, name: '', text: '', mode: 'new', updating: false })}
          >
            Add config
          </button>
        )}
        <button className={folders.length > 0 ? 'ghost small' : 'small'} disabled={busy} onClick={() => void addFolder()}>
          Add folder
        </button>
      </div>
      {folders.map((folder) => (
        <Folder
          key={folder.path}
          folder={folder}
          onRemove={() => removeKubeFolder(hostId, folder.path)}
          onUpdate={(file) => setDraft({ folder: folder.path, name: file.name, text: '', mode: 'merge', updating: true })}
        />
      ))}
      {draft && (
        <form className="repos-kube-form" onSubmit={(event) => void save(event)}>
          <div className="repos-kube-fields">
            {draft.updating ? (
              <span>
                Update <span className="repos-mono">{draft.name}</span>
              </span>
            ) : (
              <>
                {folders.length > 1 && (
                  <select
                    value={draft.folder}
                    aria-label="Folder"
                    onChange={(event) => setDraft({ ...draft, folder: event.target.value })}
                  >
                    {folders.map((folder) => (
                      <option key={folder.path} value={folder.path}>
                        {folder.path}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="File name, like dev.yaml"
                  aria-label="File name"
                  spellCheck={false}
                />
              </>
            )}
            <button type="button" className="ghost small" disabled={busy} onClick={() => void fromFile()}>
              From a file on this computer…
            </button>
          </div>
          <textarea
            value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            placeholder="Paste the kubeconfig YAML"
            aria-label="Kubeconfig"
            spellCheck={false}
            autoComplete="off"
            rows={8}
          />
          {draft.updating && (
            <div className="repos-kube-modes" role="radiogroup" aria-label="How to update the file">
              {(['merge', 'replace'] as const).map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="kube-mode"
                    checked={draft.mode === mode}
                    onChange={() => setDraft({ ...draft, mode })}
                  />
                  {MODE_TEXT[mode]}
                </label>
              ))}
            </div>
          )}
          <div className="row">
            <button className="primary small" type="submit" disabled={busy || !draft.name.trim() || !draft.text.trim()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="ghost small"
              onClick={() => {
                setDraft(null)
                setError(null)
              }}
            >
              Cancel
            </button>
          </div>
          <p className="repos-kerberos-note muted">
            Written readable by you only. Replace and Merge keep the old file as {draft.name || 'the name'}.bak; Merge
            rewrites the file as plain YAML, so its comments go. Loom never shows it to Claude.
          </p>
        </form>
      )}
      {error && <p className="repos-kerberos-note error-text">{error}</p>}
    </div>
  )
}

function Folder(props: { folder: KubeFolder; onRemove: () => Promise<void>; onUpdate: (file: KubeFile) => void }) {
  const { folder } = props
  return (
    <div className="repos-kube-folder">
      <div className="repos-folder-head">
        <span className="repos-path" title={folder.path}>
          {folder.path}
        </span>
        <span className="spacer" />
        <ConfirmButton
          label="Remove"
          confirmLabel="Stop watching?"
          title="Stop listing this folder in Loom (its files stay)"
          className="ghost small"
          onConfirm={props.onRemove}
        />
      </div>
      {folder.error && <p className="repos-note error-text">{folder.error}</p>}
      {folder.files === null && <p className="repos-note">Connect to the workspace to read its kubeconfigs.</p>}
      {folder.files?.length === 0 && !folder.error && <p className="repos-note">No kubeconfigs in this folder.</p>}
      {folder.files?.map((file) => (
        <KubeFileRow key={file.path} file={file} onUpdate={() => props.onUpdate(file)} />
      ))}
    </div>
  )
}

function KubeFileRow({ file, onUpdate }: { file: KubeFile; onUpdate: () => void }) {
  const count = `${file.contexts.length} ${file.contexts.length === 1 ? 'context' : 'contexts'}`
  return (
    <details className="repos-kube-file">
      <summary>
        <span className="repos-mono">{file.name}</span>
        {file.error ? (
          <span className="error-text">{file.error}</span>
        ) : (
          <span className="muted">
            {count}
            {file.currentContext && ` · current ${file.currentContext}`}
          </span>
        )}
        <span className="spacer" />
        <span className="muted" title={new Date(file.mtimeMs).toLocaleString()}>
          {timeAgo(new Date(file.mtimeMs).toISOString())}
        </span>
        <button
          className="ghost small"
          onClick={(event) => {
            event.preventDefault()
            onUpdate()
          }}
        >
          Update
        </button>
      </summary>
      <ul>
        {file.contexts.map((context) => (
          <li key={context.name}>
            <span className="repos-mono">{context.name}</span>
            {context.name === file.currentContext && <span className="repos-kube-current">current</span>}
            {context.server && <span className="muted">{context.server}</span>}
            {context.namespace && <span className="muted">ns {context.namespace}</span>}
            <span className="muted">{context.auth}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
