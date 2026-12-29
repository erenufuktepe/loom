import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { tabKey } from '../state/editors'
import { useDrafts } from '../state/drafts'
import { hostLabel } from '../state/hosts'
import { projectColour } from '../state/projectColour'
import { cardStarts, skillStarts } from '../state/starts'
import { cardPrompt, useLoom } from '../state/store'
import { useStart } from '../state/useStart'
import { Composer } from './Composer'
import { OutsideSessions } from './OutsideSessions'

const PLACEHOLDER = 'Message Claude… (Enter to send, Shift+Enter for a new line)'
/** Rows per kind of starting point: a hint of what's there, not a catalogue. */
const FEW = 3

/** A repo's empty conversation: no job exists until the first message is sent, or a Claude Code chat is brought in. */
export function DraftChat({ projectId }: { projectId: string }) {
  const project = useLoom((s) => s.projects.find((p) => p.id === projectId))
  const startChat = useLoom((s) => s.startChat)
  const choices = useLoom((s) => s.draftChoices)
  const models = useLoom((s) => s.models[projectId])
  const setDraftChoices = useLoom((s) => s.setDraftChoices)
  const hosts = useLoom((s) => s.hosts)
  const showNewJob = useLoom((s) => s.showNewJob)
  const skills = useLoom((s) => s.skills[projectId])
  const jobs = useLoom((s) => s.jobs)
  const draftKey = tabKey({ kind: 'chat', projectId })
  const { fill, focusKey } = useStart(draftKey)
  const offered = useMemo(
    () => (skills?.status === 'ready' ? skillStarts(skills.skills, Object.values(jobs), projectId, FEW) : []),
    [skills, jobs, projectId],
  )
  if (!project) return <div className="empty">This repo is no longer in Loom.</div>

  return (
    <DraftPage
      title={
        <>
          New chat in{' '}
          <span className="draft-repo" style={{ '--repo-colour': projectColour(projectId) } as CSSProperties}>
            <span className="app-repo-swatch" aria-hidden />
            {project.name}
          </span>
        </>
      }
      place={
        <span>
          Works in your checkout on {project.hostId ? hostLabel(hosts, project.hostId) : 'this computer'}. For a separate branch,{' '}
          <button
            className="link"
            onClick={() => showNewJob(projectId, { prompt: useDrafts.getState().drafts[draftKey]?.text ?? '' })}
          >
            make it a job
          </button>
          .
        </span>
      }
      composer={
        <Composer
          onSend={(text, attachments) => startChat(projectId, text, attachments)}
          placeholder={PLACEHOLDER}
          autoFocus
          focusKey={focusKey}
          choices={choices}
          models={models}
          onChoices={setDraftChoices}
        />
      }
    >
      <CardStarts projectId={projectId} onPick={fill} />
      {offered.length > 0 && (
        <Starts title="Skills">
          <ul className="start-list">
            {offered.map((skill) => (
              <li key={skill.name}>
                <button className="start-row" onClick={() => fill(`/${skill.name} `)} title={skill.description}>
                  <span className="start-code">/{skill.name}</span>
                  <span className="start-title quiet">{skill.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </Starts>
      )}
      <Starts title="Started in a terminal or IDE">
        <OutsideSessions projectId={projectId} few={FEW} />
      </Starts>
    </DraftPage>
  )
}

/** The first screen of a chat: the message box, where it runs right under it, then things to start from. */
export function DraftPage(props: { title: ReactNode; place: ReactNode; composer: ReactNode; children?: ReactNode }) {
  return (
    <section className="draft-page">
      <div className="draft-column">
        <h1>{props.title}</h1>
        {props.composer}
        <div className="draft-place">{props.place}</div>
        <div className="draft-starts">{props.children}</div>
      </div>
    </section>
  )
}

export function Starts({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  )
}

/** To do cards: a click puts the card's text in the message box, to read or change before sending. */
export function CardStarts({ projectId, onPick }: { projectId: string | null; onPick: (text: string) => void }) {
  const view = useLoom((s) => s.jiraCards)
  const cards = view.status === 'ready' ? cardStarts(view.cards, projectId, FEW) : []
  if (cards.length === 0) return null
  return (
    <Starts title="To do in Jira">
      <ul className="start-list">
        {cards.map((card) => (
          <li key={card.key}>
            <button className="start-row" onClick={() => onPick(cardPrompt(card))}>
              <span className="start-code">{card.key}</span>
              <span className="start-title">{card.summary}</span>
              {card.priority && <span className="start-meta">{card.priority}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Starts>
  )
}
