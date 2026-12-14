# Meaningful Titles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jobs take Claude Code's AI title after a turn and can be renamed inline.

**Architecture:** `Job.titleSource` (migration 9); a `SessionTitles` reader in main (local via the SDK, remote via the transcript file on the machine); `LoomServices` refreshes after each turn end; `jobs.rename` IPC; inline edit in the renderer.

**Tech Stack:** Electron main + Claude Agent SDK, React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-meaningful-titles-design.md`

## Global Constraints

- Title sources: `auto`, `ai`, `user`, `jira`. `user` and `jira` are never overwritten automatically.
- A failed title read never surfaces to the user and never changes the title.
- Style: single quotes, no semicolons, ~120 cols; tests mirror `src/` under `tests/`.

## Review Focus

- A job renamed while its turn is running: the turn-end refresh must not overwrite the rename (Task 1 test).
- An AI title identical to the first prompt (Claude Code had none): no change (Task 1 test).
- A Coder job whose transcript file is missing or unreadable: title unchanged, no error (Task 1 test).

---

### Task 1: Title sources, refresh and rename (main + renderer)

**Files:**
- Modify: `src/shared/models.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/db/LoomDatabase.ts`, `src/main/jobs/JobStore.ts`, `src/main/jobs/JobManager.ts`, `src/main/LoomServices.ts`, renderer `store.ts`, `JobsView.tsx`, `JobView.tsx`, `app.css`, `AGENTS.md`
- Create: `src/main/agent/SessionTitles.ts`
- Test: mirrored files under `tests/`

**Interfaces:**
- `models.ts`: `export type TitleSource = 'auto' | 'ai' | 'user' | 'jira'`; `Job.titleSource: TitleSource`.
- Migration 9: `ALTER TABLE jobs ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'; UPDATE jobs SET title_source = 'jira' WHERE jira_key IS NOT NULL;`
- `JobManager.create`: `jira` when `jiraKey`, else `user` when `input.title` is given, else `auto`.
- `SessionTitles`: `read(job: Job, context: { cwd: string; machine: Machine | null }): Promise<{ title: string; source: 'ai' | 'user' } | null>` — local uses `getSessionInfo`; remote parses the transcript JSONL on `machine` (encoded folder name as Claude Code computes it — copy the SDK's rule).
- `LoomServices`: after each turn end, for `auto`/`ai` jobs with a `sessionId`, read and, if different, update title + source and emit the job (re-read the job first so a rename during the read wins).
- IPC `jobs.rename(jobId: string, title: string): Promise<Job>` — trims, refuses empty, sets `user`, calls `renameSession` for local sessions (errors ignored).
- Renderer: double-click title (Jobs list row, conversation header) → inline input; Enter saves via `jobs.rename`, Escape cancels.

- [ ] Step 1: failing tests (migration backfill; create sources; refresh applies an AI title, prefers customTitle as `user`, ignores a title equal to the first prompt, never touches `user`/`jira`, keeps a rename made during the read, swallows read failures; remote transcript parsing; `jobs.rename`).
- [ ] Step 2: run, watch fail; implement; `npm test && npm run typecheck && npm run lint && npm run build`.
- [ ] Step 3: verify inline rename in the app with the scratch driver (no Claude call).
- [ ] Step 4: commit.
