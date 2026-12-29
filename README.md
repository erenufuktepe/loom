# Loom

One window for many projects and many Claude Code jobs, on macOS and Windows.

Add your repos, start jobs in them (a chat, a Jira card or one of your Claude Code skills) and let several run at once. Each job is a real Claude Code session in that folder, so your `CLAUDE.md`, settings, skills and plugins all apply. Jobs run in Claude Code's auto mode by default: safe actions go through, and Loom asks you only when Claude Code isn't sure.

Works with [Claude Code](https://code.claude.com); not an Anthropic product.

## What it does

**Run jobs**

- **New chat** starts a general chat above your repos. It can answer questions, or start jobs in your repos for you.
- **New job** starts from a description, a Jira card or a skill, optionally on its own branch.
- **Separate branches**: such a job works in its own git worktree, so several jobs can change one repo without touching your checkout. Deleting the job keeps the branch.
- **Three at a time**: more jobs wait in a queue. Jobs and conversations are saved, and continue after a restart.
- **Model, effort and mode** per job: Auto, Accept edits, Ask me or Plan.
- **Files and images**: paste, drop or pick them into a message.
- **Outside chats**: continue a Claude Code chat you started in a terminal or an IDE.

**Keep track**

- **Home** shows what needs you, what's working and what's ready to review, with your Jira cards and pull requests.
- **Approvals**: allow once, allow for the rest of the job, or deny, from Home, Watch or the job itself.
- **Watch** shows up to four jobs side by side, live.
- **Notifications** when a job finishes or needs you while Loom is in the background, a count on the taskbar or Dock icon, and a mark in the sidebar on jobs you haven't looked at since they ended.
- **Subagents** show as they run: what each one does, its steps and its report.

**Review the work**

- **Changes** beside the conversation: every edit, commit and new file of the job as a diff you can edit.
- **Files**: browse, edit and save. Loom never overwrites what Claude changed meanwhile.
- **Open PR** asks Claude to push the branch and open a draft pull request.

**Find things**

- **Command palette** (Ctrl+P, Cmd+P on macOS): any job, repo, page or action. "Keyboard shortcuts" in it lists all keys.
- **Chats** (Ctrl+K, Cmd+K on macOS): every chat, by title, repo, branch, Jira key or what was said in it.

**Connect** (all optional)

- **Jira**: your cards on Home and on a board; drag a card to move it, or start working on it in one click. You sign in to Atlassian in your browser, and the tokens are encrypted by the OS. Your Atlassian admin may have to allow the Atlassian MCP connector first.
- **GitHub**: your open pull requests and the ones to review, through the [`gh`](https://cli.github.com) CLI and its login.
- **Other machines**: add your own Linux servers over SSH, or [Coder](https://coder.com) workspaces; the jobs of repos there run there.
- **Workspaces**: add a folder that holds your repos and Loom lists every one in it. A machine can have several.
- **Kerberos and kubeconfigs** per machine: renew a ticket; see the kubeconfigs in folders you pick, and add or merge new ones.

Four themes: Dark Modern, Hyperspace, Spellbook and Ancient Realm.

## Requirements

Git, and Claude Code logged in on the machine: run `claude`, then `/login`. Loom has no login of its own — it uses whatever Claude Code uses (your subscription login, an API key, or Bedrock/Vertex settings). The status bar shows which account is active, and warns if `ANTHROPIC_API_KEY` is set in the environment, since that key then pays for usage.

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
