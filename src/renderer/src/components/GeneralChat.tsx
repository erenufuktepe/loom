import { useLoom } from '../state/store'
import { defaultGeneralRoot, placeLabel } from '../state/general'
import { Composer } from './Composer'

const LOOM_FOLDER = ''

/** A new general chat: it runs above your repos, answers about any of them and can start jobs in them. */
export function GeneralChat() {
  const roots = useLoom((s) => s.roots)
  const hosts = useLoom((s) => s.hosts)
  const hostStates = useLoom((s) => s.hostStates)
  const chosen = useLoom((s) => s.generalRootId)
  const setGeneralRoot = useLoom((s) => s.setGeneralRoot)
  const startGeneralChat = useLoom((s) => s.startGeneralChat)
  const choices = useLoom((s) => s.draftChoices)
  const setDraftChoices = useLoom((s) => s.setDraftChoices)
  const rootId = chosen === undefined ? defaultGeneralRoot(roots, hostStates) : chosen
  const hostLabel = (hostId: string) => hosts.find((host) => host.id === hostId)?.label

  return (
    <section className="job-view">
      <header className="job-head">
        <h2>New chat</h2>
        <label className="general-place">
          <span className="muted">Runs in</span>
          <select
            value={rootId ?? LOOM_FOLDER}
            onChange={(event) => setGeneralRoot(event.target.value === LOOM_FOLDER ? null : event.target.value)}
          >
            {roots.map((root) => (
              <option key={root.id} value={root.id}>
                {placeLabel(root, hostLabel)}
              </option>
            ))}
            <option value={LOOM_FOLDER}>Loom's folder · this computer</option>
          </select>
        </label>
      </header>
      <div className="transcript draft-chat">
        <p className="muted">
          Ask about any repo, a bug, or plan a Jira card. Claude can also start jobs in your repos, each on its own
          branch, after you approve; they show in the sidebar, where you can open and continue them.
        </p>
      </div>
      <Composer
        onSend={(text) => startGeneralChat(text)}
        placeholder="Message Claude… (Enter to send, Shift+Enter for a new line)"
        autoFocus
        choices={choices}
        models={undefined}
        onChoices={setDraftChoices}
      />
    </section>
  )
}
