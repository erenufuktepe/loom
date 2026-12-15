# Standup section — design

## Why

Draft the daily standup reply ("Yesterday / Today / Roadblocks") from what the user actually did: Claude Code
sessions on this computer and on Coder workspaces, pull requests and Jira cards. The user pastes it into the team
thread; Loom posts nothing.

## Approaches

- **A. Loom collects facts, one Claude call writes them up (picked).** Fast, cheap, the same every day, runs no
  commands on the user's behalf. Costs a few dozen lines of gathering code.
- B. A Claude Code job with a "write my standup" prompt: little code, but slow, costly, varies run to run, and can't
  read workspace transcripts without extra wiring.
- C. Plain list, no AI: free, but doesn't read like a standup post; the user rewrites it every morning.

A skill was considered and left out: a skill is instructions for an agent with tools (approach B). Tuning the style is
done with an editable **Style** text instead, stored locally (the repo is public: no team format or example posts in
code; the default is a neutral Yesterday / Today / Roadblocks).

## What the user sees

A **Standup** section in the right panel, below GitHub, folded like the others, with ↻.

- Header line: the window ("Since Fri") and counts (sessions, PRs).
- Session list: project folder name + title, a badge for the workspace it ran on (none for this computer).
- PR line: merged / opened / reviewed in the window.
- "⚠ <workspace> stopped, not checked" for each known workspace that isn't running.
- **Write update** → editable text box with the draft, **Copy** button. **Style…** opens an editable text (paste a
  past update as the example).

## Rules

- **Window**: from the start of the last working day (local time; Monday → Friday) until now, so it covers
  "completed so far" today as well.
- **Sessions**: every Claude Code transcript under `~/.claude/projects` modified in the window, on this computer and
  on each known workspace that's already running. A stopped workspace is never started. Per session: folder (`cwd`),
  title (last `custom-title` / `ai-title`), user prompts in the window, last assistant text; trimmed to size caps.
  Includes sessions run outside Loom.
- **GitHub** (`gh`): PRs authored and merged, authored and opened, and reviewed by the user, in the window.
- **Jira**: the user's In Progress cards (already loaded by the Jira panel) — feed "Today".
- **Write update**: one SDK call, no tools, small model, prompt = facts + Style + format rules. Draft is editable,
  kept in memory until restart.
- **Loading**: the activity list loads when the section mounts and on ↻; Claude runs only on Write update.
- Not in scope: posting to Slack, a skill, saving drafts.

## Left to the builder

Finding transcripts on a workspace (one `find` with `-newermt`), size caps, exact `gh` queries, model choice.

## Revision (2026-12-15, after first test)

The one-call Haiku draft read thin (a workspace timed out, so it saw only PRs, and it had no card detail). Changes:

- **Write update runs the user's `/scrum:daily draft` skill** (their own `scrum` plugin) as a Loom job on a project on
  this computer: it gathers Jira, GitHub, git, sessions (this computer and Coder) and Outlook itself, asks which cards
  are for today, and writes the post in its own format. `StandupWriter` and the Style setting are removed.
- **Workspaces are read with one filtering command** (drop tool calls, tool results and thinking, keep the last 2 MB
  per file) instead of SFTP per file; 60 s per workspace.
- The session list stays as the at-a-glance view.

## Revision 2 (2026-12-15)

The panel shows only the skill's post. Loom's own session/PR list and its gathering code are gone. `/scrum:daily
draft` runs as a background job in a hidden project on an empty folder of Loom's own (no local project needed), once a
day when the panel first shows (a restart reuses that day's job), and again on ↻.
