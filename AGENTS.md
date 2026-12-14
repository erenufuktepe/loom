# AGENTS.md — Loom

Instructions for coding agents working in this repo. `CLAUDE.md` imports this file, so Claude Code reads it too: edit this one.

Electron desktop app (macOS + Windows): many projects, many concurrent Claude Code jobs, one window. Engine is the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) in the main process.

**Public repo.** Never commit work content: company names, internal URLs, repo names, ticket keys, team plugins, transcripts, screenshots of real jobs. Everything work-specific is discovered at runtime on the user's machine.

## Commands

- `npm run dev`: app in dev (`electron-vite dev --watch`: renderer hot-reloads, main/preload changes restart Electron)
- `npm test`: unit tests (Vitest, `tests/` mirrors `src/`, shared fakes in `tests/fixtures/index.ts`)
- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm run test:smoke`: `tests/smoke/*.smoke.ts` against the real local Claude Code login. Costs real usage; run it on purpose, not in CI.
- `npm run dist:mac` / `dist:win`: installers in `release/`

## Layout

- `src/main/`: Electron main. `LoomServices` builds the object graph and the IPC handler map. `agent/` = SDK wrapper (`AgentSession`, `MessageNormalizer`, `PermissionBroker`, `ClaudeProbe`), `jobs/` = `JobManager` + `JobStore`, `projects/`, `jira/` (Atlassian MCP client + OAuth), `settings/` (`SettingsStore` in SQLite, `SecretStore` for tokens), `git/` (`Git` CLI runner, `WorktreeManager`, `DiffParser`), `github/` (`GitHubService`), `platform/` (`runCommand` for CLIs, Claude binary path), `db/` (`node:sqlite`, migrations by `PRAGMA user_version`).
- `src/preload/`: exposes `window.loom` (typed by `LoomApi` in `src/shared/ipc.ts`). Built as CJS because the renderer is sandboxed.
- `src/shared/`: types shared by all three processes. Adding an IPC method = `LoomApi` + `INVOKE_CHANNELS` + preload + `LoomServices.handlers()`; the `Handlers` type fails the build if one is missing.
- `src/renderer/`: React 19 + Zustand (`state/store.ts`). No router.

## Things that aren't obvious

- **SQLite is `node:sqlite`**, not better-sqlite3: no native module to rebuild for Electron. Electron 45 ships Node 24.
- **The CLI is a native binary per platform** (`@anthropic-ai/claude-agent-sdk-<platform>-<arch>`, optional dependency). Packaged builds unpack it (`asarUnpack` in `electron-builder.yml`) and pass `pathToClaudeCodeExecutable` (`src/main/platform/claudeExecutable.ts`). In dev the SDK finds it itself.
- **Sessions use streaming input** (`MessageQueue`): one CLI process per job stays up between turns; `JobManager` closes it after 10 idle minutes and resumes by `sessionId` on the next message.
- **Cost from the SDK is a running total per process**; `JobManager.addCost` stores only the difference. It's priced at API rates even on a Claude plan, so the renderer hides dollars when `AuthState.subscription` is true (plan login and no `ANTHROPIC_API_KEY` in the environment).
- **Skills come from `query.supportedCommands()`** in the project folder (`ClaudeProbe`), which includes plugins and project skills. Probing sends no prompt, so it costs nothing.
- **Options are explicit**: `settingSources: ['user','project','local']` and the `claude_code` system-prompt preset, so jobs behave like the CLI.
- **Navigation**: `will-navigate` only allows reloads of the app's own page.
- **Jira goes through Atlassian's MCP server** (`https://mcp.atlassian.com/v2/mcp`), with Loom as its own MCP client (`@modelcontextprotocol/sdk`), not through Claude. OAuth: dynamic client registration, PKCE, loopback redirect on fixed port 47615 (`OAuthCallbackServer`, checks `state`). One site only (`jira.site` setting). v2 `getAccessibleAtlassianResources` returns `cloudId` + `products`, not `id`/`name`; `JiraResultParser` searches for shapes instead of fixed paths. `LOOM_DEBUG_JIRA=1` logs raw tool results — they contain work data, never paste them into the repo.
- **Secrets**: `SecretStore` uses safeStorage's async API (the sync one is deprecated), loads once at startup and writes changes in order; reads are sync for the MCP SDK's `OAuthClientProvider`.
- **Worktrees**: `<userData>/worktrees/<repo>/<branch>`. A job stores `worktree` (JSON column: `root`, `path` = project subfolder inside it, `branch`, `baseRef`) and its session runs in `path`. Changes = `git diff <baseRef>` (working tree vs base, so commits + edits) plus untracked files read directly. Deleting a job keeps the branch; a dirty worktree needs `ServiceHost.confirm`. `LoomServices.createJob` validates before creating a worktree and removes it if job creation fails. Tests use real git (`tempRepo` fixture, `core.autocrlf=false`).
- Default branch names come from `src/shared/branchName.ts`: `<key>-<summary>` kebab-case, no `/` (the owner's branch rule).
- No Prettier config: match the existing style (single quotes, no semicolons, ~120 cols) by hand.
- **Linked project folders**: `project_roots` table; projects carry `root_id` and `hidden`. `RepoScanner` lists direct child folders with a `.git` entry (no dot folders, no git process); `ProjectStore.sync` adds new repos, adopts a project with the same path, and deletes vanished ones only when they have no jobs. `LoomServices.rescan` runs on page load and window `focus` (skipped within 2 s) and emits a `projects` event only when the visible lists changed. Removing a linked repo hides it (jobs kept, "Show N hidden" brings it back); unlinking keeps repos with jobs as standalone projects.
- **Layout is VS Code's** (`App.tsx`): activity bar, a left side bar with three views (`sideView`: Jobs, Explorer, Source Control), an editor area with tabs, a right side bar (`RightPanel`: Jira + GitHub, `rightPanelOpen`), status bar. Side bar widths are CSS variables set by `Sash` (no re-render while dragging). Keys: Ctrl/Cmd+B, Ctrl/Cmd+Alt+B, Ctrl/Cmd+Shift+J/E/G, Ctrl/Cmd+W.
- **Editor tabs** (`state/editors.ts`, pure and tested): a job's conversation, the new-job form, a file, or a diff. File and diff tabs open as a preview (single click, italic) that the next preview replaces unless it has unsaved edits; editing or a double click keeps it. File/diff state lives in `openFiles`/`compares` keyed by `tabKey`, so a tab switch keeps unsaved edits; closing a dirty tab asks with `window.confirm`.
- **Which folder the side bar shows**: `workScope` = the active job (`jobScope`: its worktree, or `{ kind: 'project' }` for a job without one) else `activeProjectId`. Activating a tab moves it to that tab's job or project. Explorer and Source Control both use it; `changes` and `files` are keyed by `compareKey(scope)`. Change lists load whenever the folder changes (the activity bar shows the count); file lists only when the Explorer is open.
- **Source Control**: a job's worktree vs its `baseRef` (`git diff <baseRef>` plus untracked), a project's repo top-level vs `HEAD` (git's empty tree when there are no commits). Paths are from the repo root. A click opens a diff tab: `@codemirror/merge`, side by side (`MergeView`) or inline (`unifiedMergeView`, `diffLayout` in localStorage), unchanged runs collapsed, Alt+F5 / Shift+Alt+F5 move between changes. `compare.read(scope, path, oldPath)` gives the before side from git (`WorktreeManager.original`) and the after side from disk; `compare.save` writes the after side with the same mtime guard as files. A list refresh (manual or turn end) reloads open diffs without unsaved edits.
- **Explorer / files**: `files.list|read|write(scope, …)`; `FileService` lists the folder (job: `worktree.root`, else the project path) with `git ls-files -co --exclude-standard` (plain walk skipping `.git`/`node_modules` when not a repo), reads text up to 2 MB (NUL byte = binary) and refuses any path outside the folder. Saves pass the `mtimeMs` the file was read with; a mismatch returns `{ ok: false, reason: 'conflict' }` (a result, since errors lose their class over IPC) so Claude's edits are never overwritten. A turn end reloads the job's open files with no unsaved edits.
- **Editor theme** (`components/editorTheme.ts`): VS Code Dark Modern chrome, Dark+ syntax colours and its diff colours, shared by `CodeEditor` and `DiffEditor`; `languageColours` adds colours scoped to one language (YAML keys/values). App colours are the same palette in `styles/app.css`.
- **File icons are VS Code's Seti theme**, vendored in `src/renderer/src/assets/seti/` (font, mapping JSON and MIT licences, copied unchanged from `microsoft/vscode` `extensions/theme-seti/icons`; refresh by copying again). Seti matches most files by VS Code language id, so `state/fileIcons.ts` carries an extension → language id table; order is VS Code's: whole name, longest extension, language, `_default`. No folder icons, as in VS Code.
- **Syntax colours**: `state/syntax.ts` matches a file name against `@codemirror/language-data` (~100 languages, `Dockerfile` by whole name) and loads that language lazily (its own chunk); Markdown gets `codeLanguages` so fenced blocks are coloured. Editors start plain and `useLanguage` swaps the language in through a `Compartment` when it arrives.
- **Job activity**: `MessageNormalizer` emits `activity` (thinking / writing / tool) from stream events; `JobManager` stamps it, sends `activity` events only on change and clears them at turn end. Transient, never stored. What's stored is `turnStartedAt` and `lastOutcome` (`done`/`stopped`/`failed`; `resetInterrupted` marks cut-off turns `stopped`). All wording lives in the renderer's `jobLabel`.
- **Approvals**: jobs run in the permission mode from `ApprovalModeSetting` (`jobs.approvalMode`, default `auto`; `acceptEdits` and `default` also offered, `bypassPermissions` never). Passed as `permissionMode` when a session opens; changing it calls `setPermissionMode` on open sessions. Auto mode still sends calls the classifier can't decide to `canUseTool` → `PermissionBroker`.
- **GitHub goes through the `gh` CLI** and its existing login (no Loom sign-in): `gh search prs --state=open` across every repo. "To review" = `user-review-requested:@me` (personal requests only; `--review-requested` would add team requests) plus `--reviewed-by=@me -author:@me` (requested first, deduped by URL), so a PR stays listed after you review it until it's merged or closed. gh missing or logged out shows a note, not an error.
- `LOOM_USER_DATA` points the app at a separate data folder (dev, tests).
- Renderer state: don't call setState in effects; trigger loads from event handlers (see `NewJob` → `loadSkills`).

## Roadmap

Plan: M0–M3 done (scaffold, one job, many jobs + resume, skill launcher), plus the Jira panel, M4 done (worktree per job + Changes tab). Next: M5 release polish (signing, auto-update, work/personal profiles via `CLAUDE_CONFIG_DIR`) when teammates want it.
