import { useMemo, useRef, useState } from 'react'
import type { JiraCard, SkillInfo } from '@shared/models'
import { useDrafts, type NewJobForm } from '../state/drafts'
import { errorText, hostLabel } from '../state/hosts'
import {
  cardInput,
  cardTitle,
  defaultBranch,
  offeredCards,
  SOURCES,
  startBlocker,
  startLabel,
  startPlan,
  type JobSource,
} from '../state/newJob'
import { IS_MAC, keysText } from '../state/shortcuts'
import { rememberedProject, useLoom, type JobDraft } from '../state/store'
import { ChatControls } from './ChatControls'
import { BranchIcon, RefreshIcon } from './Icons'
import { PageHead } from './Page'

/** The New job page: what Claude should do (your words, a Jira card or a skill), then the repo, optionally on its own branch. */
export function NewJob({ projectId: initialProjectId, draft }: { projectId: string; draft: JobDraft | null }) {
  const projects = useLoom((s) => s.projects)
  const hosts = useLoom((s) => s.hosts)
  const createJob = useLoom((s) => s.createJob)
  const loadSkills = useLoom((s) => s.loadSkills)
  const loadRepo = useLoom((s) => s.loadRepo)
  const loadModels = useLoom((s) => s.loadModels)
  const loadJiraCards = useLoom((s) => s.loadJiraCards)
  const jiraCards = useLoom((s) => s.jiraCards)
  const choices = useLoom((s) => s.draftChoices)
  const setDraftChoices = useLoom((s) => s.setDraftChoices)
  // Kept in the store: another tab showing takes this page away, and what's filled in must still be there after.
  const formKey = `${initialProjectId}:${draft?.jiraKey ?? ''}`
  const kept = useDrafts((s) => (s.newJob?.key === formKey ? s.newJob.form : null))
  const putNewJob = useDrafts((s) => s.putNewJob)
  const patchNewJob = useDrafts((s) => s.patchNewJob)
  const [initial] = useState<NewJobForm>(() => ({
    projectId: initialProjectId,
    source: draft?.jiraKey ? 'jira' : 'prompt',
    // A draft from a card (Set up…) opens on that card.
    card: jiraCards.status === 'ready' ? (jiraCards.cards.find((c) => c.key === draft?.jiraKey) ?? null) : null,
    skill: null,
    prompt: draft?.prompt ?? '',
    isolate: Boolean(draft?.jiraKey),
    branchEdit: null,
    error: null,
    submitting: false,
  }))
  const form = kept ?? initial
  const { projectId, source, card, skill, prompt, isolate, branchEdit, error, submitting } = form
  const change = (patch: Partial<NewJobForm>) => {
    if (!patchNewJob(formKey, patch)) putNewJob(formKey, { ...form, ...patch })
  }
  const box = useRef<HTMLTextAreaElement>(null)
  /** The card or skill list shows again, to pick another. */
  const [picking, setPicking] = useState(false)
  const repoView = useLoom((s) => s.repos[projectId])
  const models = useLoom((s) => s.models[projectId])

  const repo = repoView?.status === 'ready' ? repoView.repo : null
  const unread = repoView?.status === 'ready' && repoView.failed === true
  const useWorktree = isolate && repo !== null
  // A draft's card that isn't in the loaded list still counts, by its key and title.
  const jiraKey = card?.key ?? draft?.jiraKey
  const title = card ? cardTitle(card) : draft?.title
  const branch = branchEdit ?? defaultBranch(source, prompt, title, skill)
  const blocker = startBlocker({
    source,
    hasInput: source === 'skill' ? skill !== null : prompt.trim().length > 0,
    hasCard: source !== 'jira' || card !== null || Boolean(draft?.jiraKey),
    isolate,
    repo: repoView,
    branch,
  })
  const project = projects.find((p) => p.id === projectId)

  const changeProject = (id: string) => {
    change({ projectId: id, skill: null })
    void loadRepo(id)
    void loadModels(id)
    if (source === 'skill') void loadSkills(id)
  }

  const pickSource = (next: JobSource) => {
    setPicking(false)
    if (next === 'skill') void loadSkills(projectId)
    if (next === 'jira' && jiraCards.status !== 'ready') void loadJiraCards(false)
    change({
      source: next,
      ...(next === 'prompt' ? { card: null } : {}),
      ...(card ? { prompt: cardInput(card, next) } : {}),
    })
  }

  const pickCard = (picked: JiraCard) => {
    change({ card: picked, prompt: cardInput(picked, source), isolate: true, branchEdit: null })
    const remembered = rememberedProject(picked, projects)
    if (remembered) changeProject(remembered)
    toPrompt()
  }

  /** The list folds to the pick, and the prompt is next. */
  const toPrompt = () => {
    setPicking(false)
    box.current?.focus()
  }

  const start = async () => {
    if (blocker || submitting) return
    change({ submitting: true, error: null })
    try {
      await createJob(
        {
          projectId,
          kind: source === 'skill' ? 'skill' : 'chat',
          prompt,
          skill: source === 'skill' ? skill?.name : undefined,
          // A skill job's title comes from the command; a chat about a card keeps the card's title.
          title: source === 'skill' ? undefined : title,
          jiraKey,
          branch: useWorktree ? branch.trim() : undefined,
          ...choices,
        },
        card?.stage === 'todo',
      )
    } catch (err) {
      // With its tab closed there's no form to show it on: the app's own notice does.
      if (!patchNewJob(formKey, { error: errorText(err), submitting: false })) throw err
    }
  }

  const prompting = source === 'skill' ? 'Input for the skill' : 'What should Claude do?'
  const chosenKey = card?.key ?? draft?.jiraKey ?? null

  return (
    <section className="new-job-page">
      <div className="new-job-form">
        <PageHead title={jiraKey ? `New job for ${jiraKey}` : 'New job'} />

        <div className="segmented" role="radiogroup" aria-label="Start from">
          {SOURCES.map((option) => (
            <label key={option.source}>
              <input
                type="radio"
                name="new-job-source"
                checked={source === option.source}
                onChange={() => pickSource(option.source)}
              />
              {option.label}
            </label>
          ))}
        </div>

        {source === 'jira' &&
          (chosenKey && !picking ? (
            <Chosen code={chosenKey} text={card?.summary ?? draft?.title?.replace(`${chosenKey} `, '')} onChange={() => setPicking(true)} />
          ) : (
            <CardPicker selected={chosenKey} onPick={pickCard} />
          ))}
        {source === 'skill' &&
          (skill && !picking ? (
            <Chosen code={`/${skill.name}`} text={skill.description} onChange={() => setPicking(true)} />
          ) : (
            <SkillPicker
              projectId={projectId}
              selected={skill}
              onSelect={(chosen) => {
                change({ skill: chosen })
                toPrompt()
              }}
            />
          ))}

        <div className="new-job-box">
          <textarea
            ref={box}
            value={prompt}
            onChange={(event) => change({ prompt: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void start()
            }}
            aria-label={prompting}
            placeholder={source === 'skill' ? (skill?.argumentHint ? `${prompting}: ${skill.argumentHint}` : `${prompting}, if it takes any`) : prompting}
            rows={source === 'skill' ? 3 : 7}
            autoFocus
          />
          <div className="new-job-where">
            <select aria-label="Repo" value={projectId} onChange={(event) => changeProject(event.target.value)}>
              {projects.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} · {hostLabel(hosts, option.hostId)}
                  {card?.suggestedProjectId === option.id ? ` · usual for ${card.projectKey}` : ''}
                </option>
              ))}
            </select>
            {(repo || (unread && isolate)) && (
              <label className="check">
                <input type="checkbox" checked={isolate} onChange={(event) => change({ isolate: event.target.checked })} />
                Work on a separate branch
              </label>
            )}
            {useWorktree && (
              <span className="new-job-branch">
                <BranchIcon size={14} />
                <input
                  value={branch}
                  onChange={(event) => change({ branchEdit: event.target.value })}
                  aria-label="Branch name"
                  placeholder="branch-name"
                  spellCheck={false}
                />
              </span>
            )}
          </div>
          <div className="new-job-actions">
            <ChatControls choices={choices} models={models} onChoices={setDraftChoices} />
            <span className="spacer" />
            {blocker && !submitting && (
              <span className="muted" id="new-job-blocker">
                {blocker}
              </span>
            )}
            <button
              className="primary new-job-start"
              disabled={blocker !== null || submitting}
              aria-describedby={blocker ? 'new-job-blocker' : undefined}
              title={keysText('Mod+Enter', IS_MAC)}
              onClick={() => void start()}
            >
              {submitting ? (useWorktree ? 'Creating the branch…' : 'Starting…') : startLabel(card)}
            </button>
          </div>
        </div>

        {isolate && unread ? (
          <p className="new-job-plan error-text">
            Couldn't read this repo, so its branch can't be made.{' '}
            <button className="link" onClick={() => void loadRepo(projectId)}>
              Try again
            </button>
          </p>
        ) : (
          project && <p className="new-job-plan">{startPlan(project.name, repoView, isolate)}</p>
        )}
        {error && (
          <pre className="error-text" role="alert">
            {error}
          </pre>
        )}
      </div>
    </section>
  )
}

/** The card or skill picked, in one line above the prompt. */
function Chosen({ code, text, onChange }: { code: string; text: string | undefined; onChange: () => void }) {
  return (
    <div className="new-job-chosen">
      <span className="start-code">{code}</span>
      <span className="start-title">{text}</span>
      <button className="link" onClick={onChange}>
        Change
      </button>
    </div>
  )
}

function CardPicker({ selected, onPick }: { selected: string | null; onPick: (card: JiraCard) => void }) {
  const jira = useLoom((s) => s.jira)
  const view = useLoom((s) => s.jiraCards)
  const connectJira = useLoom((s) => s.connectJira)
  const refresh = useLoom((s) => s.loadJiraCards)
  if (jira?.state !== 'connected') {
    return (
      <p className="new-job-note">
        Connect Jira to start from one of your cards.{' '}
        {jira?.state === 'disconnected' && (
          <button className="link" onClick={() => void connectJira()}>
            Connect Jira
          </button>
        )}
      </p>
    )
  }
  if (view.status === 'error') {
    return (
      <p className="new-job-note">
        <span className="error-text">{view.message}</span>{' '}
        <button className="link" onClick={() => void refresh(true)}>
          Try again
        </button>
      </p>
    )
  }
  if (view.status !== 'ready') return <p className="new-job-note">Loading your cards…</p>
  const cards = offeredCards(view.cards)
  if (cards.length === 0) {
    return (
      <p className="new-job-note">
        No To do or In progress cards are assigned to you.{' '}
        <button className="icon-button" onClick={() => void refresh(true)} title="Look again" aria-label="Look again">
          <RefreshIcon size={14} />
        </button>
      </p>
    )
  }
  return (
    <ul className="start-list new-job-options" aria-label="Your Jira cards">
      {cards.map((card) => (
        <li key={card.key}>
          <button className="start-row" onClick={() => onPick(card)} aria-pressed={card.key === selected}>
            <span className="start-code">{card.key}</span>
            <span className="start-title">{card.summary}</span>
            <span className="start-meta">{card.status}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function SkillPicker(props: { projectId: string; selected: SkillInfo | null; onSelect: (skill: SkillInfo) => void }) {
  const view = useLoom((s) => s.skills[props.projectId])
  const [filter, setFilter] = useState('')

  const visible = useMemo(() => {
    const skills = view?.status === 'ready' ? view.skills : []
    const needle = filter.trim().toLowerCase()
    if (!needle) return skills
    return skills.filter((s) => s.name.toLowerCase().includes(needle) || s.description.toLowerCase().includes(needle))
  }, [view, filter])

  if (!view || view.status === 'loading') return <p className="new-job-note">Looking up skills for this repo…</p>
  if (view.status === 'error') return <pre className="error-text">{view.message}</pre>

  return (
    <div className="new-job-skills">
      <input
        type="search"
        placeholder={`Find one of ${view.skills.length} skills and commands`}
        aria-label="Filter skills"
        value={filter}
        autoFocus
        onChange={(e) => setFilter(e.target.value)}
      />
      {visible.length === 0 ? (
        <p className="new-job-note">No skill matches “{filter.trim()}”.</p>
      ) : (
        <ul className="start-list new-job-options" aria-label="Skills">
          {visible.map((skill) => (
            <li key={skill.name}>
              <button
                className="start-row"
                onClick={() => props.onSelect(skill)}
                aria-pressed={props.selected?.name === skill.name}
                title={skill.description}
              >
                <span className="start-code">/{skill.name}</span>
                <span className="start-title quiet">{skill.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
