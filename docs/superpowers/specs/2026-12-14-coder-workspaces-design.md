# Coder workspaces as remote locations

## Why

The owner's code lives in Coder workspaces that run in a different cluster, reached over a VPN; that's where it builds, runs, and can reach cluster services. Today they open those workspaces in VS Code through the Coder extension and run Claude Code inside them. Loom only works with folders on this machine. They want the same Loom workflow — projects, linked repo folders, jobs, Explorer, Source Control, diffs, worktrees — for folders inside a Coder workspace.

## Goals

- Pick a Coder workspace and a folder in it, as a project or as a linked folder of repos.
- Jobs for those projects run Claude Code **inside the workspace** (its tools, builds, cluster access, its Claude login), with the conversation, approvals and activity in Loom like local jobs.
- Explorer, file editing, Source Control, diffs and worktrees work on the workspace's disk and git exactly as they do locally.
- Clear errors for the cases that will actually happen: not on the VPN, not logged in to Coder, workspace stopped, connection dropped mid-job.

## Non-goals

- Installing or logging in Claude Code inside a workspace. It's already set up there; if it isn't, Loom says so.
- Creating, deleting or configuring Coder workspaces (only start a stopped one).
- Remotes other than Coder (plain SSH servers, devcontainers). The design keeps them possible, nothing more.
- Running Loom itself remotely.

## Anti-goals

- A remote action that silently runs locally (or the reverse): a remote project never touches this machine's disk or git.
- Work data in the repo: no deployment URLs, workspace names or org names in code, tests or docs. Everything is discovered at runtime.
- Depending on the VS Code Coder extension's private files.

## Approaches considered

**How Loom reaches Coder** (the owner chose):
1. **Coder CLI** (chosen): `coder` installed on this machine and logged in once (`coder login <url>`); Loom uses its documented commands. Stable, supports listing and starting workspaces, and gives clear VPN/login errors.
2. Reuse the VS Code Coder extension's bundled CLI and token: no extra login, but private files that can change with any update.
3. Plain SSH via `coder config-ssh`: generic, but still needs the CLI and loses workspace listing and status.

**How commands reach the workspace** (builder's call, recorded here):
1. **One SSH connection per workspace over `coder ssh --stdio`** (chosen): Loom spawns `coder ssh --stdio <workspace>` and runs the `ssh2` library (pure JS, MIT) over its stdin/stdout. One connection carries many exec channels at once and SFTP for files, so a diff or a file listing costs a channel, not a new VPN round-trip handshake.
2. A new `coder ssh <workspace> -- <command>` per call: simplest, but every git call and file read pays connection setup over the VPN; a Source Control refresh would take seconds.
3. A persistent shell with a home-made framing protocol: one connection, but reinvents what SSH already multiplexes.

## Design

### Machines

A **machine** is where a project's files and commands live: this computer, or one Coder workspace. Everything in the main process that touches files or runs commands goes through a `Machine`:

- `exec(command, args, cwd)` → stdout text (non-zero exit → `CommandError`, same as today's `runCommand`).
- `readFile`, `writeFile`, `stat` (with `mtimeMs`), `readdir` (with file/folder kinds).
- `spawn(command, args, { cwd, env })` → a child-process-like object (stdin/stdout/stderr streams, exit) for Claude Code.
- `path`: Node's `path.win32`/`path.posix` as the machine needs. Remote paths are always POSIX; no remote path ever goes through the local `path` module.
- `homeDir()`.

`LocalMachine` wraps what exists today (`node:fs`, `runCommand`, `path`). `CoderMachine` implements it over the SSH connection: exec channels for commands, SFTP for files, and an exec channel for `spawn`. `Git`, `FileService`, `WorktreeManager`, `RepoScanner` and `ClaudeProbe` take a `Machine` instead of using `node:fs` and `runCommand` directly; their logic stays the same.

### Hosts and storage

New migration:
- Table `hosts (id, kind, workspace, agent, label, created_at)`. `kind` is `'coder'`; `workspace` is Coder's `owner/name`; `agent` is the Coder agent name, null when the workspace has one agent (Loom then targets `owner/name`, else `owner/name.agent`); `label` is what Loom shows. *(Builder's call: supported now because it's a column today and a migration later; the add flow shows an agent picker only when a workspace has more than one.)*
- `projects` and `project_roots` get `host_id` (null = this computer, `ON DELETE CASCADE` is **not** used: removing a host is refused while it has projects).
- A project's path is unique per host, not globally.

### Coder CLI

- Found on PATH, or at a path set in Loom's settings. Missing → the "Add a Coder workspace" flow explains how to install it.
- `coder whoami` (or equivalent) checks the login; not logged in → "Run `coder login <your Coder URL>` in a terminal, then try again." Loom never handles the session token.
- `coder list -o json` lists the owner's workspaces with status; `coder start <workspace>` starts a stopped one when the user asks.
- Network failures from any `coder` call → "Can't reach Coder. Are you connected to the VPN?" (with the CLI's own message underneath).

### Connections

- One `CoderMachine` connection per workspace, opened on first use, kept while Loom runs, closed after 10 idle minutes when no job session uses it (matches the job idle timeout).
- **Stopped workspaces (owner's decision): ask first.** The owner already runs Coder's own autostart/autostop schedules, and Loom leaves those alone. When Loom needs a workspace that is stopped (opening a job or its Explorer, sending a message, a rescan the user asked for), it shows "<workspace> is stopped. Start it?" with a Start button; nothing starts without that click. Focus rescans never start a workspace: a stopped one is skipped like an unreachable one. While starting, the workspace's state reads "Starting…", and Loom carries on with the action once Coder reports it running.
- An open connection with a running job is expected to count as activity and push autostop back; the first spike confirms this.
- A dropped connection is reopened on the next use. Jobs running when it drops fail their turn with "Lost the connection to <workspace>"; their `sessionId` stays, so the next message resumes them (as with local idle-closed sessions).
- The status bar shows each connected workspace and its state (connecting / connected / unreachable).

### Jobs in a workspace

- `AgentSession` passes `spawnClaudeCodeProcess` for remote projects. It starts `claude` inside the workspace with the SDK's arguments, through a login shell so the workspace's PATH applies: `bash -lc 'exec claude "$@"' claude <args…>`. The local `pathToClaudeCodeExecutable` is ignored there.
- Environment: a fixed allowlist, not prefixes. Forwarded: variables named `CLAUDE_CODE_*` and `CLAUDE_AGENT_SDK_*` that the SDK sets for its child (entrypoint, SDK version and similar). Never forwarded: `ANTHROPIC_*` (a local API key would override the workspace's own login and change who is billed), `CLAUDE_CONFIG_DIR` (a local path), PATH, HOME, and everything else. *(Builder's call.)*
- `cwd` is the remote path. Worktrees live at `<remote home>/.loom/worktrees/<repo>/<branch>`.
- Permission mode, approvals, activity, cost and transcripts behave as for local jobs.
- Before the first job on a workspace, Loom checks `claude --version` there. Missing → "Claude Code isn't installed in <workspace>." Below **2.1.326** (the SDK's documented floor for its default startup mode) → "Claude Code <version> in <workspace> is too old for Loom; update it there to 2.1.326 or newer." Newer versions are allowed; if the SDK still can't start it, its own startup error is shown with both versions named. Loom never installs or updates Claude in a workspace. *(Builder's call, following the non-goal.)*
- **No orphaned Claude processes.** The remote launcher records its process id in `~/.loom/run/<jobId>.pid` and runs `claude` in its own process group. When a connection drops, the next connection to that workspace kills any process group still recorded for a job before starting a new session, so two processes never work on one session. A job's Stop and its idle close also kill the group. *(Builder's call: the anti-goal rules out a stray process that keeps editing files.)*
- Skills and the login check (`ClaudeProbe`) run in the workspace too, so the skill list and the subscription flag reflect the workspace's Claude setup.
- **Login is per machine.** `auth.check` takes a host id; the store keeps one auth state per machine. Whether dollars are shown follows the machine of the job being shown (a workspace on an API key shows them even when this computer is on a plan login), and the status bar's total adds only jobs on machines that show dollars. *(Builder's call.)*

### Files, git and linked folders

- Explorer, file read/save (with the existing mtime guard), Source Control, diffs, `git cat-file`, worktrees and linked-folder scans all run on the project's machine.
- Linked folders on a workspace are rescanned like local ones (startup, focus, refresh) but only when that workspace is connected; an unreachable workspace keeps its projects (same rule as a missing local folder).

### UI

- **Add**: the Jobs header's add and link buttons open a small chooser: "This computer" (today's folder dialog) or a Coder workspace from `coder list`. Picking a workspace (starting it first if stopped, after asking) opens a folder browser over that workspace's disk, starting at its home folder.
- **Jobs view**: projects and linked folders of a workspace sit under a section named after the workspace, with its connection state; local ones sit where they are today.
- **Open folder** on a remote job opens it in VS Code through the Coder extension's URL (`vscode://coder.coder-remote/open?…`), since there is no local folder to open.

## Constraints

- No work content in the repo (see AGENTS.md); tests use fakes or a local SSH-less `Machine`.
- Electron main stays the only place with system access; the renderer only sees host ids and labels.
- `ssh2` is a runtime dependency of main (it ships in the installer).

## Risks to check first

1. **SSH auth over `coder ssh --stdio`**: the Coder agent's SSH server is expected to accept the connection without a key (the tunnel is already authenticated). Confirm with a spike against a real workspace before anything else; if it needs a key, Loom generates one and the spike finds how the agent accepts it.
2. **CLI/SDK version match**: the SDK drives the CLI over a protocol that changes between versions. Confirm Loom's SDK can drive the workspace's `claude`; if not, decide between pinning a CLI version in the workspace and shipping the matching CLI there.

## Left to the builder

The `Machine` interface's exact shape; how `CoderMachine` adapts an SSH channel to the SDK's `SpawnedProcess`; connection pooling details; the folder browser's look; test layout (a fake `Machine` for unit tests; the spike and an opt-in smoke test for real Coder).
