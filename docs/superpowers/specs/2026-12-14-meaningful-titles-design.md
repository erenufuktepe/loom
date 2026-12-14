# Meaningful conversation titles

## Why

Jobs are named after the first line of the first message, which is often long or vague. Claude Code already writes its own short AI title for each session; the owner wants Loom to show that, and to rename jobs by hand.

## Design (approved)

- Each job records where its title came from: `auto` (first line of the first message), `ai` (Claude Code's title), `user` (renamed by the owner, or a title typed in the New job form) or `jira` (`KEY summary`). Existing jobs: `jira` when they have a Jira key, else `auto`.
- When a turn ends, a job whose title is still `auto` (or `ai`, so a later, better AI title can replace an earlier one) reads its session's title from Claude Code:
  - Local projects: the SDK's `getSessionInfo(sessionId, { dir })`. Its `customTitle` (set by `/rename` in the CLI) wins and makes the title `user`; otherwise an AI-generated summary that differs from the first prompt becomes the title (`ai`).
  - Coder projects: the same fields read from the session's transcript file on the workspace (`~/.claude/projects/<encoded folder>/<sessionId>.jsonl`), over the machine connection.
  - Nothing found, or a read that fails: the title stays as it is (never an error to the user).
- `user` and `jira` titles are never overwritten.
- Rename: double-click a job's title in the Jobs list or the conversation header to edit it inline (Enter saves, Escape cancels, empty is refused). The job becomes `user`, and for local sessions the name is passed to Claude Code (`renameSession`) so `claude --resume` shows it; for Coder sessions the rename stays in Loom.

## Approaches considered

1. **Claude Code's own title, read after each turn** (chosen): free, matches what the CLI shows.
2. A separate short Claude call to name each job: costs usage every time and duplicates what Claude Code already does.
3. Keep first lines and only allow renaming: doesn't answer "more meaningful".

## Left to the builder

The exact transcript line shapes for AI and custom titles (read them from the SDK's own parser in `node_modules/@anthropic-ai/claude-agent-sdk`), and the inline-edit look.
