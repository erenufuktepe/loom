# Chat Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each conversation has its own model, effort and mode, chosen from controls under the message box and applied to the live session.

**Architecture:** Jobs store `model`, `effort`, `mode`; `JobManager` opens sessions with them and applies changes to open sessions through the SDK (`setModel`, `applyFlagSettings({ effortLevel })`, `setPermissionMode`). `ClaudeProbe` also reads `supportedModels()` per machine. The renderer's composer gets a rounded box with three dropdowns; the status-bar Approvals control goes away.

**Tech Stack:** Electron main + Claude Agent SDK, React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-chat-controls-design.md`

## Global Constraints

- Modes offered: `auto` (Auto), `acceptEdits` (Accept edits), `default` (Ask me), `plan` (Plan). `bypassPermissions` and `dontAsk` are never offered.
- Effort levels: `low`, `medium`, `high`, `xhigh`, `max`; only the chosen model's `supportedEffortLevels` are shown.
- `null` model or effort = Claude Code's own default (no option passed to the SDK).
- Last choices live in settings key `jobs.lastChoices`; when absent, `mode` falls back to the old `jobs.approvalMode` setting, then `auto`.
- Existing jobs keep working: new columns are nullable; a null `mode` uses the last choices' mode.
- Style: single quotes, no semicolons, ~120 cols; tests mirror `src/` under `tests/`.

## Review Focus

- A model the machine no longer offers (stored on an old job): the session still opens; the dropdown shows the stored id as its own option. Test in Task 1 (session opens with the stored model string) and Task 2 (option rendered).
- Changing mode while a turn is running: applied via `setPermissionMode` without interrupting the turn. Test in Task 1 with a fake session.
- A Coder project: models come from the workspace (probe with the remote spawn). Test in Task 1 that `models.list` for a remote project probes with that project's machine.
- Switching to Plan then back: the job's stored mode and the session both follow. Task 1 test.
- Effort on a model without effort support: effort is cleared (null) when the model changes to one that doesn't list it. Task 2 helper test.

---

### Task 1: Main process — choices on jobs, live changes, model list

**Files:**
- Modify: `src/shared/models.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/db/LoomDatabase.ts`, `src/main/jobs/JobStore.ts`, `src/main/jobs/JobManager.ts`, `src/main/agent/AgentSession.ts`, `src/main/agent/ClaudeProbe.ts`, `src/main/LoomServices.ts`
- Replace: `src/main/settings/ApprovalModeSetting.ts` → `src/main/settings/ChatChoicesSetting.ts`
- Test: the mirrored files under `tests/main/` (JobStore, JobManager, AgentSession, ClaudeProbe, LoomServices, settings, db)

**Interfaces:**
- Produces (`models.ts`): `ApprovalMode` gains `'plan'` (APPROVAL_MODES entry `{ mode: 'plan', label: 'Plan', hint: 'Claude plans and proposes changes without making them' }`); `export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'`; `export interface ChatChoices { model: string | null; effort: EffortLevel | null; mode: ApprovalMode }`; `Job` gains `model: string | null; effort: EffortLevel | null; mode: ApprovalMode | null`; `NewJobInput` gains optional `model`, `effort`, `mode`; `export interface ModelOption { value: string; displayName: string; description: string; efforts: EffortLevel[] }`.
- Migration 7: `ALTER TABLE jobs ADD COLUMN model TEXT; ALTER TABLE jobs ADD COLUMN effort TEXT; ALTER TABLE jobs ADD COLUMN mode TEXT;`
- `ChatChoicesSetting`: `get(): ChatChoices`, `set(choices: ChatChoices): void` (validates mode and effort).
- `Session` gains `setModel(model: string | null): Promise<void>` and `setEffort(effort: EffortLevel | null): Promise<void>`; `SessionConfig` gains `model?: string`, `effort?: EffortLevel`.
- `JobManager`: `create` stores the input's choices (missing ones from `ChatChoicesSetting`); sessions open with the job's model/effort/mode (null mode → setting's mode); `setChoices(jobId, patch: Partial<ChatChoices>): Promise<Job>` persists, emits the job, and applies each changed field to an open session; `setApprovalMode` is removed.
- `ClaudeProbe`: `models(cwd, { on? }): Promise<ModelOption[]>` from `query.supportedModels()` in the same probe as skills (cached the same way).
- IPC: `jobs.setChoices(jobId, patch)`, `models.list(projectId)`, `settings.chatChoices()`; remove `settings.approvalMode` / `settings.setApprovalMode`. `jobs.create` and `jobs.setChoices` also save the resulting choices as `jobs.lastChoices`.

- [ ] Step 1: failing tests for each interface (migration keeps old jobs with null choices; create uses defaults then explicit values; session opens with model/effort/mode; `setChoices` on an open session calls the three SDK methods only for changed fields and doesn't interrupt a running turn; `models.list` for a remote project probes on the workspace; `ChatChoicesSetting` falls back to `jobs.approvalMode`).
- [ ] Step 2: run them, watch them fail.
- [ ] Step 3: implement.
- [ ] Step 4: `npm test && npm run typecheck` (renderer errors from removed IPC may remain for Task 2) — pass.
- [ ] Step 5: commit.

### Task 2: Renderer — the chat box

**Files:**
- Create: `src/renderer/src/components/ChatControls.tsx`, `src/renderer/src/state/chatChoices.ts`
- Modify: `src/renderer/src/state/store.ts`, `src/renderer/src/components/Composer.tsx`, `JobView.tsx`, `DraftChat.tsx`, `NewJob.tsx`, `StatusBar.tsx`, `src/renderer/src/styles/app.css`, `AGENTS.md`
- Test: `tests/renderer/chatChoices.test.ts`

**Interfaces:**
- Consumes: Task 1 IPC and types.
- Produces: pure helpers in `chatChoices.ts`: `effortsFor(models: ModelOption[], model: string | null): EffortLevel[]`; `withModel(choices, model, models): ChatChoices` (clears an effort the new model doesn't support); `modelLabel(models, value): string` (`Default` for null; the raw id when unknown). Store: `chatChoices` (last used), `models: Record<projectId, { status: 'loading' } | { status: 'ready'; models: ModelOption[] } | { status: 'error'; message: string }>`, `loadModels(projectId)` (triggered from openJob / opening a chat tab, never from effects), `setJobChoices(jobId, patch)`, `setDraftChoices(patch)`; `startChat` and the New job form pass the current choices.
- UI: Composer becomes a rounded box: textarea, then a row with Model / Effort / Mode dropdowns and Send. Status bar Approvals removed.

- [ ] Step 1: failing tests for the helpers; run; implement; pass.
- [ ] Step 2: wire store and components; `npm test && npm run typecheck && npm run lint && npm run build`.
- [ ] Step 3: verify in the app with the scratch driver (box layout; mode change persists on a job; effort hidden for a model without efforts — use a stubbed model list if the probe can't run).
- [ ] Step 4: AGENTS.md bullet; commit.

### Task 3: Suggested next message (Tab to accept)

**Files:**
- Modify: `src/main/agent/AgentSession.ts` (option), `src/main/agent/MessageNormalizer.ts`, `src/main/jobs/JobManager.ts`, `src/shared/models.ts` (event), `src/renderer/src/state/store.ts`, `src/renderer/src/components/Composer.tsx`, `src/renderer/src/components/JobView.tsx`
- Test: `tests/main/agent/MessageNormalizer.test.ts`, `tests/main/jobs/JobManager.test.ts`, `tests/main/agent/AgentSession.test.ts`, `tests/renderer/` for any pure helper

**Interfaces:**
- `AgentSession.options` sets `promptSuggestions: true`.
- `MessageNormalizer` turns `{ type: 'prompt_suggestion', suggestion }` into a normalized `{ type: 'suggestion'; text: string }` event.
- `LoomEvent` gains `{ type: 'suggestion'; jobId: string; text: string | null }`. `JobManager` emits the text when the session reports one and emits `null` when the job sends a message or a turn starts. Not stored.
- Store: `suggestions: Record<jobId, string>`; `apply` handles the event. Composer gets an optional `suggestion` prop: shown as the placeholder when the box is empty, with a `Tab` hint; Tab on an empty box fills it (prevents focus moving), cursor at the end.

- [ ] Step 1: failing tests (normalizer maps the message; options include `promptSuggestions: true`; JobManager emits the suggestion and clears it on send/turn start).
- [ ] Step 2: implement; `npm test && npm run typecheck && npm run lint && npm run build`.
- [ ] Step 3: verify the Tab behaviour in the app by emitting a suggestion event through the driver (no real Claude call).
- [ ] Step 4: commit.
