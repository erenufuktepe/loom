import { useLoom } from '../state/store'
import { Composer } from './Composer'

/** A repo's empty conversation: no job exists until the first message is sent. */
export function DraftChat({ projectId }: { projectId: string }) {
  const project = useLoom((s) => s.projects.find((p) => p.id === projectId))
  const startChat = useLoom((s) => s.startChat)
  const choices = useLoom((s) => s.draftChoices)
  const models = useLoom((s) => s.models[projectId])
  const setDraftChoices = useLoom((s) => s.setDraftChoices)
  if (!project) return <div className="empty">This project no longer exists.</div>

  return (
    <section className="job-view">
      <header className="job-head">
        <h2>New chat</h2>
        <span className="muted">{project.name}</span>
      </header>
      <div className="transcript draft-chat">
        <p className="muted">Ask Claude anything about {project.name}. Your first message starts the job.</p>
      </div>
      <Composer
        onSend={(text) => startChat(projectId, text)}
        placeholder="Message Claude… (Enter to send, Shift+Enter for a new line)"
        autoFocus
        choices={choices}
        models={models}
        onChoices={setDraftChoices}
      />
    </section>
  )
}
