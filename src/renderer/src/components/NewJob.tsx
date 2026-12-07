import { useMemo, useState } from "react";
import type { JobKind, SkillInfo } from "@shared/models";
import { useLoom, type JobDraft } from "../state/store";

export function NewJob({
  projectId: initialProjectId,
  draft,
}: {
  projectId: string;
  draft: JobDraft | null;
}) {
  const projects = useLoom((s) => s.projects);
  const createJob = useLoom((s) => s.createJob);
  const loadSkills = useLoom((s) => s.loadSkills);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [kind, setKind] = useState<JobKind>("chat");
  const [skill, setSkill] = useState<SkillInfo | null>(null);
  const [prompt, setPrompt] = useState(draft?.prompt ?? "");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canStart = kind === "chat" ? prompt.trim().length > 0 : skill !== null;

  const start = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await createJob({
        projectId,
        kind,
        prompt,
        skill: skill?.name,
        // A skill job's title comes from the command; a chat about a card keeps the card's title.
        title: kind === "chat" ? draft?.title : undefined,
        jiraKey: draft?.jiraKey,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <section className="new-job">
      <h2>{draft?.jiraKey ? `New job for ${draft.jiraKey}` : "New job"}</h2>
      <label className="field">
        <span>Project</span>
        <select
          value={projectId}
          onChange={(event) => {
            setProjectId(event.target.value);
            setSkill(null);
            if (kind === "skill") void loadSkills(event.target.value);
          }}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} — {project.path}
            </option>
          ))}
        </select>
      </label>

      <div className="segmented" role="radiogroup" aria-label="Job type">
        <button
          className={kind === "chat" ? "on" : ""}
          onClick={() => {
            setKind("chat");
            // Back from a skill: the card's own prompt again, unless the input was changed.
            if (draft?.jiraKey && prompt === draft.jiraKey)
              setPrompt(draft.prompt);
          }}
          role="radio"
          aria-checked={kind === "chat"}
        >
          Chat
        </button>
        <button
          className={kind === "skill" ? "on" : ""}
          onClick={() => {
            setKind("skill");
            void loadSkills(projectId);
            // Skills like /dev:ship take the card key, not the whole chat prompt.
            if (draft?.jiraKey && prompt === draft.prompt)
              setPrompt(draft.jiraKey);
          }}
          role="radio"
          aria-checked={kind === "skill"}
        >
          Run a skill
        </button>
      </div>

      {kind === "skill" && (
        <SkillPicker
          projectId={projectId}
          selected={skill}
          onSelect={setSkill}
        />
      )}

      <label className="field">
        <span>
          {kind === "skill"
            ? `Input${skill?.argumentHint ? ` (${skill.argumentHint})` : " (optional)"}`
            : "What should Claude do?"}
        </span>
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              canStart &&
              !submitting
            )
              void start();
          }}
          rows={6}
          autoFocus
        />
      </label>

      {error && <pre className="error-text">{error}</pre>}
      <div className="row">
        <button
          className="primary"
          disabled={!canStart || submitting}
          onClick={() => void start()}
        >
          Start job
        </button>
        <span className="muted">Ctrl/Cmd+Enter</span>
      </div>
    </section>
  );
}

function SkillPicker(props: {
  projectId: string;
  selected: SkillInfo | null;
  onSelect: (skill: SkillInfo) => void;
}) {
  const view = useLoom((s) => s.skills[props.projectId]);
  const [filter, setFilter] = useState("");

  const visible = useMemo(() => {
    const skills = view?.status === "ready" ? view.skills : [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(needle) ||
        s.description.toLowerCase().includes(needle),
    );
  }, [view, filter]);

  if (!view || view.status === "loading")
    return <p className="muted">Looking up skills for this project…</p>;
  if (view.status === "error")
    return <pre className="error-text">{view.message}</pre>;

  return (
    <div className="skill-picker">
      <input
        placeholder={`Filter ${view.skills.length} skills and commands`}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <ul>
        {visible.map((skill) => (
          <li key={skill.name}>
            <button
              className={
                props.selected?.name === skill.name ? "skill on" : "skill"
              }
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
  );
}
