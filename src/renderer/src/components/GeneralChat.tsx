import { useLoom } from '../state/store'
import { defaultGeneralRoot, placeLabel } from '../state/general'
import { useStart } from '../state/useStart'
import { Composer } from './Composer'
import { CardStarts, DraftPage } from './DraftChat'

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
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const { fill, focusKey } = useStart('general')
  const rootId = chosen === undefined ? defaultGeneralRoot(roots, hosts, hostStates) : chosen
  const hostLabel = (hostId: string) => hosts.find((host) => host.id === hostId)?.label

  return (
    <DraftPage
      title="New chat"
      place={
        roots.length === 0 ? (
          <span>
            Claude can't see your repos yet.{' '}
            <button className="link" onClick={() => showLocationPicker('root')}>
              Add the workspace that holds them
            </button>
          </span>
        ) : (
          <>
            <label className="general-place">
              Runs in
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
            <span>Ask about any repo. Claude can start jobs in them too, after you approve.</span>
          </>
        )
      }
      composer={
        <Composer
          onSend={startGeneralChat}
          placeholder="Message Claude… (Enter to send, Shift+Enter for a new line)"
          autoFocus
          focusKey={focusKey}
          choices={choices}
          models={undefined}
          onChoices={setDraftChoices}
        />
      }
    >
      <CardStarts projectId={null} onPick={fill} />
    </DraftPage>
  )
}
