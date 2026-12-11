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
- **Job activity**: `MessageNormalizer` emits `activity` (thinking / writing / tool) from stream events; `JobManager` stamps it, sends `activity` events only on change and clears them at turn end. Transient, never stored. What's stored is `turnStartedAt` and `lastOutcome` (`done`/`stopped`/`failed`; `resetInterrupted` marks cut-off turns `stopped`). All wording lives in the renderer's `jobLabel`.
- **Approvals**: jobs run in the permission mode from `ApprovalModeSetting` (`jobs.approvalMode`, default `auto`; `acceptEdits` and `default` also offered, `bypassPermissions` never). Passed as `permissionMode` when a session opens; changing it calls `setPermissionMode` on open sessions. Auto mode still sends calls the classifier can't decide to `canUseTool` → `PermissionBroker`.
- **GitHub goes through the `gh` CLI** and its existing login (no Loom sign-in): `gh search prs --state=open` across every repo. "To review" = `user-review-requested:@me` (personal requests only; `--review-requested` would add team requests) plus `--reviewed-by=@me -author:@me` (requested first, deduped by URL), so a PR stays listed after you review it until it's merged or closed. gh missing or logged out shows a note, not an error.
- `LOOM_USER_DATA` points the app at a separate data folder (dev, tests).
- Renderer state: don't call setState in effects; trigger loads from event handlers (see `NewJob` → `loadSkills`).

## Roadmap

Plan: M0–M3 done (scaffold, one job, many jobs + resume, skill launcher), plus the Jira panel, M4 done (worktree per job + Changes tab). Next: M5 release polish (signing, auto-update, work/personal profiles via `CLAUDE_CONFIG_DIR`) when teammates want it.
