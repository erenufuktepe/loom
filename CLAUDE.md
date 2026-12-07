# CLAUDE.md — Loom

Electron desktop app (macOS + Windows): many projects, many concurrent Claude Code jobs, one window. Engine is the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) in the main process.

**Public repo.** Never commit work content: company names, internal URLs, repo names, ticket keys, team plugins, transcripts, screenshots of real jobs. Everything work-specific is discovered at runtime on the user's machine.

## Commands

- `npm test`: unit tests (Vitest, `tests/` mirrors `src/`, shared fakes in `tests/fixtures/index.ts`)
- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm run test:smoke`: `tests/smoke/*.smoke.ts` against the real local Claude Code login. Costs real usage; run it on purpose, not in CI.
- `npm run dist:mac` / `dist:win`: installers in `release/`

## Layout

- `src/main/`: Electron main. `LoomServices` builds the object graph and the IPC handler map. `agent/` = SDK wrapper (`AgentSession`, `MessageNormalizer`, `PermissionBroker`, `ClaudeProbe`), `jobs/` = `JobManager` + `JobStore`, `projects/`, `db/` (`node:sqlite`, migrations by `PRAGMA user_version`).
- `src/preload/`: exposes `window.loom` (typed by `LoomApi` in `src/shared/ipc.ts`). Built as CJS because the renderer is sandboxed.
- `src/shared/`: types shared by all three processes. Adding an IPC method = `LoomApi` + `INVOKE_CHANNELS` + preload + `LoomServices.handlers()`; the `Handlers` type fails the build if one is missing.
- `src/renderer/`: React 19 + Zustand (`state/store.ts`). No router.

## Things that aren't obvious

- **SQLite is `node:sqlite`**, not better-sqlite3: no native module to rebuild for Electron. Electron 45 ships Node 24.
- **The CLI is a native binary per platform** (`@anthropic-ai/claude-agent-sdk-<platform>-<arch>`, optional dependency). Packaged builds unpack it (`asarUnpack` in `electron-builder.yml`) and pass `pathToClaudeCodeExecutable` (`src/main/platform/claudeExecutable.ts`). In dev the SDK finds it itself.
- **Sessions use streaming input** (`MessageQueue`): one CLI process per job stays up between turns; `JobManager` closes it after 10 idle minutes and resumes by `sessionId` on the next message.
- **Cost from the SDK is a running total per process**; `JobManager.addCost` stores only the difference.
- **Skills come from `query.supportedCommands()`** in the project folder (`ClaudeProbe`), which includes plugins and project skills. Probing sends no prompt, so it costs nothing.
- **Options are explicit**: `settingSources: ['user','project','local']` and the `claude_code` system-prompt preset, so jobs behave like the CLI.
- **Navigation**: `will-navigate` only allows reloads of the app's own page.
- `LOOM_USER_DATA` points the app at a separate data folder (dev, tests).
- Renderer state: don't call setState in effects; trigger loads from event handlers (see `NewJob` → `loadSkills`).

## Roadmap

Plan: M0–M3 done (scaffold, one job, many jobs + resume, skill launcher). Next: M4 worktree per coding job + diff view, then M5 release polish (signing, auto-update, work/personal profiles via `CLAUDE_CONFIG_DIR`) when teammates want it.
