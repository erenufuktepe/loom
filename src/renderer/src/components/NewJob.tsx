import { useMemo, useState } from 'react'
import type { JiraCard, SkillInfo } from '@shared/models'
import { useDrafts, type NewJobForm } from '../state/drafts'
import { errorText, hostLabel } from '../state/hosts'
import { cardInput, cardTitle, canStartJob, defaultBranch, offeredCards, SOURCES, startLabel, type JobSource } from '../state/newJob'
import { IS_MAC } from '../state/shortcuts'
import { rememberedProject, useLoom, type JobDraft } from '../state/store'
import { ChatControls } from './ChatControls'

/** The New job page: start from a description, a Jira card or a skill, in a repo, optionally on its own branch. */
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
  const lastChoices = useLoom((s) => s.chatChoices)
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
  const repoView = useLoom((s) => s.repos[projectId])
  const models = useLoom((s) => s.models[projectId])

  const repo = repoView?.status === 'ready' ? repoView.repo : null
  const unread = repoView?.status === 'ready' && repoView.failed === true
  const useWorktree = isolate && repo !== null
  // A draft's card that isn't in the loaded list still counts, by its key and title.
  const jiraKey = card?.key ?? draft?.jiraKey
  const title = card ? cardTitle(card) : draft?.title
  const branch = branchEdit ?? defaultBranch(source, prompt, title, skill)
  const canStart = canStartJob({
    hasInput: source === 'skill' ? skill !== null : prompt.trim().length > 0,
    hasCard: source !== 'jira' || card !== null || Boolean(draft?.jiraKey),
    isolate,
    repo: repoView,
    branch,
  })
  const sameAsLast =
    choices.model === lastChoices.model && choices.effort === lastChoices.effort && choices.mode === lastChoices.mode

  const changeProject = (id: string) => {
    change({ projectId: id, skill: null })
    void loadRepo(id)
    void loadModels(id)
    if (source === 'skill') void loadSkills(id)
  }

  const pickSource = (next: JobSource) => {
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
  }

  const start = async () => {
    if (!canStart || submitting) return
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

  return (
    <section className="new-job-page">
      <div className="new-job-form">
        <h2>{jiraKey ? `New job for ${jiraKey}` : 'New job'}</h2>

        <div className="new-job-sources" role="radiogroup" aria-label="Start from">
          {SOURCES.map((option) => (
            <button
              key={option.source}
              role="radio"
              aria-checked={source === option.source}
              className={source === option.source ? 'new-job-source on' : 'new-job-source'}
              onClick={() => pickSource(option.source)}
            >
              <span className="new-job-source-label">{option.label}</span>
              <span className="new-job-source-hint">{option.hint}</span>
            </button>
          ))}
        </div>

        <label className="new-job-field">
          <span>Repo</span>
          <select value={projectId} onChange={(event) => changeProject(event.target.value)}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name} · {hostLabel(hosts, project.hostId)}
                {card?.suggestedProjectId === project.id ? ` (remembered for ${card.projectKey} cards)` : ''}
              </option>
            ))}
          </select>
        </label>

        {source === 'jira' && <CardPicker selected={card?.key ?? draft?.jiraKey ?? null} onPick={pickCard} />}
        {source === 'skill' && <SkillPicker projectId={projectId} selected={skill} onSelect={(picked) => change({ skill: picked })} />}

        <label className="new-job-field">
          <span>
            {source === 'skill'
              ? `Input${skill?.argumentHint ? ` (${skill.argumentHint})` : ' (optional)'}`
              : 'What should Claude do?'}
          </span>
          <textarea
            value={prompt}
            onChange={(event) => change({ prompt: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void start()
            }}
            rows={5}
            autoFocus
          />
        </label>

        {(repo || (unread && isolate)) && (
          <div className="new-job-branch">
            <label className="check">
              <input type="checkbox" checked={isolate} onChange={(event) => change({ isolate: event.target.checked })} />
              <span>Work on a separate branch</span>
            </label>
            {isolate && !repo && (
              <p className="error-text">
                Couldn't read this repo, so its branch can't be made.{' '}
                <button className="link" onClick={() => void loadRepo(projectId)}>
                  Try again
                </button>
              </p>
            )}
            {isolate && repo && (
              <>
                <input
                  className="branch-input"
                  value={branch}
                  onChange={(event) => change({ branchEdit: event.target.value })}
                  aria-label="Branch name"
                  spellCheck={false}
                />
                <p className="muted hint">
                  A new worktree from {repo.branch ?? 'the current commit'} in its own folder. Your checkout stays as it is.
                </p>
              </>
            )}
          </div>
        )}

        {error && (
          <pre className="error-text" role="alert">
            {error}
          </pre>
        )}
        <div className="new-job-actions">
          <ChatControls choices={choices} models={models} onChoices={setDraftChoices} />
          {sameAsLast && <span className="muted">Same as your last job</span>}
          <span className="spacer" />
          <button className="primary new-job-start" disabled={!canStart || submitting} onClick={() => void start()}>
            {submitting && useWorktree ? 'Creating worktree…' : startLabel(card)}
            <kbd>{IS_MAC ? '⌘ ↵' : 'Ctrl ↵'}</kbd>
          </button>
        </div>
      </div>
    </section>
  )
}

function CardPicker({ selected, onPick }: { selected: string | null; onPick: (card: JiraCard) => void }) {
  const jira = useLoom((s) => s.jira)
  const view = useLoom((s) => s.jiraCards)
  const connectJira = useLoom((s) => s.connectJira)
  if (jira?.state !== 'connected') {
    return (
      <div className="new-job-field">
        <span>Card</span>
        <p className="muted">
          Connect Jira to pick one of your cards.{' '}
          {jira?.state === 'disconnected' && (
            <button className="link" onClick={() => void connectJira()}>
              Connect Jira
            </button>
          )}
        </p>
      </div>
    )
  }
  const cards = view.status === 'ready' ? offeredCards(view.cards) : []
  return (
    <div className="new-job-field">
      <span>Card</span>
      {view.status === 'error' && <p className="error-text">{view.message}</p>}
      {(view.status === 'loading' || view.status === 'idle') && <p className="muted">Loading your cards…</p>}
      {view.status === 'ready' && cards.length === 0 && <p className="muted">No To do or In progress cards assigned to you.</p>}
      <div className="new-job-cards">
        {cards.map((card) => (
          <button
            key={card.key}
            className={card.key === selected ? 'new-job-card on' : 'new-job-card'}
            onClick={() => onPick(card)}
            aria-pressed={card.key === selected}
          >
            <span className="new-job-card-key">{card.key}</span>
            <span className="new-job-card-title">{card.summary}</span>
            <span className="muted">{card.status}</span>
          </button>
        ))}
      </div>
    </div>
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

  if (!view || view.status === 'loading') return <p className="muted">Looking up skills for this repo…</p>
  if (view.status === 'error') return <pre className="error-text">{view.message}</pre>

  return (
    <div className="new-job-field">
      <span>Skill</span>
      <div className="skill-picker">
        <input
          placeholder={`Filter ${view.skills.length} skills and commands`}
          aria-label="Filter skills"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <ul>
          {visible.map((skill) => (
            <li key={skill.name}>
              <button
                className={props.selected?.name === skill.name ? 'skill on' : 'skill'}
                onClick={() => props.onSelect(skill)}
              >
                <span className="skill-name">/{skill.name}</span>
                <span className="skill-desc">{skill.description}</span>
              </button>
            </li>
          ))}
          {visible.length === 0 && <li className="muted">No match.</li>}
        </ul>
      </div>
    </div>
  )
}
