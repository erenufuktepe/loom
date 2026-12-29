# Loom

One window for many projects and many Claude Code jobs, on macOS and Windows.

Add your project folders, start jobs in them — a chat, or one of your Claude Code skills — and let several run at once. Each job is a real Claude Code session in that folder, so your `CLAUDE.md`, settings, skills and plugins all apply. Jobs run in Claude Code's auto mode by default: safe actions go through and Loom asks you only when Claude Code isn't sure. Switch to "Accept edits" or "Ask me" from the status bar.

Works with [Claude Code](https://code.claude.com); not an Anthropic product.

## What it does

- **Projects**: any folder on your machine.
- **Jobs**: chat jobs, or skill jobs picked from the skills and commands Claude Code sees in that folder.
- **Several at once**: up to 3 jobs work at the same time; the rest wait in a queue.
- **Approvals**: tool calls show up as cards — allow once, allow that tool for the rest of the job, or deny.
- **Picks up where it stopped**: jobs and transcripts are saved locally; after a restart a job continues its Claude Code session.
- **Separate branches**: for a project in a git repository, a job can run on its own branch in its own git worktree (kept in Loom's data folder), so several jobs can change the same repo at once without touching your checkout. The **Changes** tab shows everything the job changed since the branch started: commits, edits and new files. Deleting the job removes the worktree and keeps the branch; Loom asks first if there are uncommitted changes. Needs `git` on your PATH.
- **Search**: Ctrl+K (Cmd+K on macOS) finds an old chat by its title, repo, branch or Jira key, or by anything you or Claude said in it.
- **Keyboard first**: Ctrl+P (Cmd+P on macOS) opens a command palette to find any job, repo, page or action. Ctrl+Tab and Ctrl+1–9 switch tabs, Ctrl+N starts a job and Ctrl+J goes to the next one that needs you; "Keyboard shortcuts" in the palette lists them all.
- **Notifications** when a job finishes or needs you, if Loom isn't in front.
- **Jira** (optional): connect one Atlassian site and the sidebar lists the cards assigned to you that are in progress. Click one to start a job about it in the folder you last used for that Jira project. Loom signs in to Atlassian's hosted MCP server in your browser (OAuth); the tokens are kept encrypted by the OS (Keychain / DPAPI). Your Atlassian admin may need to allow the Atlassian MCP connector first.

## Requirements

Claude Code must be logged in on the machine: run `claude`, then `/login`. Loom has no login of its own — it uses whatever Claude Code uses (your subscription login, an API key, or Bedrock/Vertex settings). The status bar shows which account is active, and warns if `ANTHROPIC_API_KEY` is set in the environment, since that key then pays for usage.

## Install

Download the `.dmg` (macOS, Apple silicon) or `.exe` (Windows) from [Releases](../../releases).

Builds are not signed yet:

- **macOS**: the first time, right-click Loom in Applications → Open → Open.
- **Windows**: SmartScreen may warn; choose More info → Run anyway.

## Develop

Node 24.

```sh
npm install
npm run dev          # app with hot reload; main and preload restart the app on change
npm test             # unit tests
npm run test:ui      # builds the app and clicks through it on made-up data; free, about 10 s
npm run lint
npm run typecheck
npm run test:smoke   # drives your real Claude Code login; uses real tokens (a few cents)
npm run dist:mac     # or dist:win: installer in release/
```

`LOOM_USER_DATA=/some/folder npm run dev` keeps a separate database, so development doesn't touch your real jobs.

Data lives in the OS app-data folder (`~/Library/Application Support/Loom` or `%APPDATA%\Loom`), in `loom.db`.

## How it fits together

```
Renderer (React)  ── typed IPC (window.loom) ──  Main process (Node)
  sidebar, tabs,                                   JobManager    one session per job, concurrency + queue, idle close
  transcript,                                      AgentSession  Claude Agent SDK query() in streaming-input mode
  approvals,                                       PermissionBroker  canUseTool → approval cards
  new job                                          ClaudeProbe   login + skills, without sending a prompt
                                                   ProjectStore / JobStore  node:sqlite
```

## License

[MIT](LICENSE)
