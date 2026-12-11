# Job Activity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make it obvious whether a job is working, waiting, finished, stopped or failed: a live status line with a timer, running steps, an explicit ending, and a short label per job in the sidebar.

**Architecture:** `MessageNormalizer` turns SDK stream events into `activity` messages; `JobManager` keeps one transient `JobActivity` per job, emits it on change, and records `turnStartedAt` / `lastOutcome` on the job (stored, so they survive restarts). The renderer stores activities from events and maps status + activity + outcome to words through one function shared by the status line, the sidebar and the dot.

**Tech Stack:** Electron main (TypeScript, `node:sqlite`), React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-job-activity-design.md`

## Global Constraints

- Style: single quotes, no semicolons, ~120 cols, no Prettier (match existing code).
- Tests mirror `src/` under `tests/`; shared fakes in `tests/fixtures/index.ts`. `npm test`, `npm run typecheck`, `npm run lint` must pass after every task.
- Adding an IPC method or event = `LoomApi`/`LoomEvent` + `INVOKE_CHANNELS` + preload + `LoomServices.handlers()`.
- Respect `prefers-reduced-motion` for any animation, as `.dot-running` does.
- Loom's own styling: no copied Claude Code visuals; the symbols `✻`, `⏺`, `⎿`, `✓` are fine as text.
- Public repo: no work content in tests or fixtures.
- Do not commit unless the user asks; the "Commit" steps below are checkpoints to run `git add` only if they have.

## Review Focus

- A session that dies mid-turn (`closed` while active) must end with `lastOutcome: 'failed'` and a cleared activity, never stay "working". → Task 4 test `ends a turn whose session dies as failed and clears activity`.
- Jobs that were mid-turn when the app quit come back with no live process: they should read "stopped", not "working" or blank. → Task 2 test `marks interrupted jobs as stopped`.
- A message sent to a job that is already running (follow-up mid-turn) must not reset `turnStartedAt`. → Task 4 test `keeps the turn start when a message arrives mid-turn`.
- Many text deltas in a row must not flood IPC with identical activity events. → Task 4 test `emits activity only when it changes`.
- Jobs created before the migration (null `turnStartedAt`, null `lastOutcome`) must render with no label and no timer, not "NaN" or a crash. → Task 5 test `gives an old job no label`.

---

### Task 1: Shared types and tool summary

**Files:**
- Modify: `src/shared/models.ts`
- Create: `src/shared/toolSummary.ts`
- Modify: `src/renderer/src/components/JobView.tsx` (delete its local `toolSummary`, import the shared one)
- Test: `tests/shared/toolSummary.test.ts`

**Interfaces:**
- Produces:
  - `export type TurnOutcome = 'done' | 'stopped' | 'failed'`
  - `export type ActivityPhase = 'thinking' | 'writing' | 'tool'`
  - `export interface JobActivity { phase: ActivityPhase; tool?: { name: string; summary: string }; since: number }`
  - `Job` gains `turnStartedAt: number | null` and `lastOutcome: TurnOutcome | null`
  - `LoomEvent` gains `| { type: 'activity'; jobId: string; activity: JobActivity | null }`
  - `export function toolSummary(input: unknown): string` (same behavior as today's `JobView` helper: first line of `command ?? file_path ?? pattern ?? url ?? description ?? skill`, else `''`)

- [ ] **Step 1: Write the failing test** `tests/shared/toolSummary.test.ts`

```ts
it('uses the first line of the most telling field', () => {
  expect(toolSummary({ command: 'npm test\n--watch' })).toBe('npm test')
  expect(toolSummary({ file_path: 'src/a.ts', pattern: 'x' })).toBe('src/a.ts')
  expect(toolSummary({ skill: 'review' })).toBe('review')
})
it('gives an empty string for anything else', () => {
  expect(toolSummary(null)).toBe('')
  expect(toolSummary({ other: 1 })).toBe('')
  expect(toolSummary({ command: 42 })).toBe('')
})
```

- [ ] **Step 2: Run** `npx vitest run tests/shared/toolSummary.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Add the types to `models.ts`, create `toolSummary.ts`, switch `JobView` to the import.** Fix the type errors the new `Job` fields cause in `JobStore.create`/`toJob` and fixtures by passing `null` for now (Task 2 stores them).
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** (if asked): `feat: shared job activity types and tool summary`

### Task 2: Store the turn record

**Files:**
- Modify: `src/main/db/LoomDatabase.ts` (append migration)
- Modify: `src/main/jobs/JobStore.ts`
- Test: `tests/main/jobs/JobStore.test.ts`, `tests/main/db/LoomDatabase.test.ts`

**Interfaces:**
- Consumes: `Job.turnStartedAt`, `Job.lastOutcome`, `TurnOutcome` (Task 1)
- Produces: `JobPatch` includes `turnStartedAt` and `lastOutcome` (columns `turn_started_at INTEGER`, `last_outcome TEXT`); `resetInterrupted()` also sets `last_outcome = 'stopped'` for the rows it resets.

- [ ] **Step 1: Write the failing tests**
  - `JobStore.test.ts` › `stores the turn start and outcome`: `create` → both null; `update(id, { turnStartedAt: 5, lastOutcome: 'done' })` → `get(id)` has `turnStartedAt: 5, lastOutcome: 'done'`.
  - `JobStore.test.ts` › `marks interrupted jobs as stopped`: job with `status: 'running'` → `resetInterrupted()` → `status: 'idle', lastOutcome: 'stopped'`; an `idle` job with `lastOutcome: 'done'` is untouched.
  - `LoomDatabase.test.ts`: bump the expected `user_version` from 3 to 4.
- [ ] **Step 2: Run** `npx vitest run tests/main/jobs/JobStore.test.ts tests/main/db`. Expected: FAIL.
- [ ] **Step 3: Implement**: migration `ALTER TABLE jobs ADD COLUMN turn_started_at INTEGER; ALTER TABLE jobs ADD COLUMN last_outcome TEXT;`, `JobRow`, `COLUMNS`, `toJob`, `resetInterrupted`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** (if asked): `feat: store each job's turn start and last outcome`

### Task 3: Activity from the SDK stream

**Files:**
- Modify: `src/main/agent/MessageNormalizer.ts`
- Test: `tests/main/agent/MessageNormalizer.test.ts`

**Interfaces:**
- Consumes: `ActivityPhase`, `toolSummary` (Task 1)
- Produces: `NormalizedMessage` gains `| { type: 'activity'; phase: ActivityPhase; tool?: { name: string; summary: string } }` (no `since`: the manager stamps time). `SessionEvent` includes it automatically.

Rules (top level only, `parent_tool_use_id === null`, like everything else):
- `stream_event` `content_block_start` with `content_block.type` `thinking` or `redacted_thinking` → `{ phase: 'thinking' }`
- `stream_event` text delta → `{ phase: 'writing' }` before the existing `delta`
- `assistant` `tool_use` block → `{ phase: 'tool', tool: { name, summary: toolSummary(input) } }` after the existing `item`
- `user` `tool_result` block → `{ phase: 'thinking' }` after the existing `item`

- [ ] **Step 1: Write the failing tests**
  - `reports thinking when a thinking block starts`: `content_block_start` thinking → `[{ type: 'activity', phase: 'thinking' }]`; same for `redacted_thinking`.
  - `reports writing alongside text deltas`: text delta → `[{ type: 'activity', phase: 'writing' }, { type: 'delta', text }]`.
  - `reports the running tool after its call`: assistant `tool_use` `{ name: 'Bash', input: { command: 'npm test' } }` → last message is `{ type: 'activity', phase: 'tool', tool: { name: 'Bash', summary: 'npm test' } }`.
  - `goes back to thinking after a tool result`.
  - Update existing expectations (`passes text deltas through`, the tool-call split test) to include the new activity messages; subagent traffic still yields `[]`.
- [ ] **Step 2: Run** `npx vitest run tests/main/agent/MessageNormalizer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in the existing `fromStreamEvent` / `fromAssistant` / `fromUser`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS (fix any `AgentSession.test` event-type list that now includes `activity`).
- [ ] **Step 5: Commit** (if asked): `feat: derive job activity from the SDK stream`

### Task 4: JobManager tracks activity and outcomes

**Files:**
- Modify: `src/main/jobs/JobManager.ts`
- Test: `tests/main/jobs/JobManager.test.ts`

**Interfaces:**
- Consumes: `activity` session events (Task 3), `JobPatch.turnStartedAt/lastOutcome` (Task 2), `LoomEvent` `activity` (Task 1)
- Produces: `JobManagerDeps.now?: () => number` (default `Date.now`); emits `{ type: 'activity', jobId, activity }` and `{ type: 'job', job }` with the new fields.

Behavior:
- `startTurn`: `update(jobId, { status: 'running', turnStartedAt: now(), lastOutcome: null })` in the same update the status uses (one `job` event). A follow-up `send` to an active job does not call `startTurn`, so the start is kept.
- `activity` event: build `{ phase, tool, since: now() }`; emit only if `phase` or `tool.name`/`tool.summary` differ from the job's current activity; store it in a `Map<string, JobActivity>`.
- `finishTurn(jobId, outcome: TurnOutcome)` replaces `finishTurn(jobId, status)`: status `failed` for `'failed'`, else `idle`; saves `lastOutcome`; if the job had an activity, deletes it and emits `activity: null`. Outcome mapping: turn-end → `stopped` if stopping, else `failed` if `isError`, else `done`; `closed` while active → `stopped` if stopping, else `failed`; `stop()` catch path → `stopped`.
- `remove` drops the job's activity entry.

- [ ] **Step 1: Write the failing tests** (`describe('activity')`, using a `now` dep the test advances)
  - `starts a turn with its start time and no outcome`: `chat('a')` at now=1000 → job `turnStartedAt: 1000, lastOutcome: null, status: 'running'`.
  - `keeps the turn start when a message arrives mid-turn`: send again at now=2000 → `turnStartedAt` still 1000.
  - `emits activity only when it changes`: emit `{ type: 'activity', phase: 'writing' }` three times → one `activity` event with `since` = now at the first; then a `tool` → second event.
  - `records done, failed and stopped`: `finishTurn()` → `lastOutcome: 'done'`; `finishTurn(0, true)` → `'failed'` + status `'failed'`; `stop()` then turn-end → `'stopped'`.
  - `ends a turn whose session dies as failed and clears activity`: activity set, then `emit({ type: 'closed' })` → `lastOutcome: 'failed'` and an `{ type: 'activity', activity: null }` event.
- [ ] **Step 2: Run** `npx vitest run tests/main/jobs/JobManager.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** (if asked): `feat: track job activity and turn outcomes`

### Task 5: Renderer state and wording

**Files:**
- Modify: `src/renderer/src/state/store.ts`
- Create: `src/renderer/src/state/jobLabel.ts`
- Test: `tests/renderer/jobLabel.test.ts`

**Interfaces:**
- Consumes: `Job`, `JobActivity`, `LoomEvent` `activity` (Task 1)
- Produces:
  - store: `activities: Record<string, JobActivity>`; `apply` handles `activity` (set or delete); `removeJob`/`job-removed` drop the entry.
  - `export interface JobLabel { short: string; line: string; live: boolean }`
  - `export function jobLabel(job: Job, activity: JobActivity | undefined): JobLabel`
  - `export function formatDuration(ms: number): string`: `'0s'`…`'59s'`, `'1m 12s'`, `'1h 3m'`

`jobLabel` table (exact copy):

| status | condition | short | line | live |
|---|---|---|---|---|
| needs-approval | | `needs you` | `Waiting for your approval` | true |
| queued | | `queued` | `Queued: waiting for a free slot` | true |
| running | activity tool | `working` | `` Running `<summary or name>`… `` | true |
| running | activity writing | `working` | `Writing…` | true |
| running | thinking or none | `working` | `Thinking…` | true |
| failed | | `failed` | `Failed` | false |
| idle | lastOutcome done / stopped / failed | `done` / `stopped` / `failed` | `Done` / `Stopped` / `Failed` | false |
| idle | lastOutcome null | `` | `` | false |

- [ ] **Step 1: Write the failing tests** in `tests/renderer/jobLabel.test.ts`: one `it` per table row (build `Job` with a small `job(patch)` helper), including `gives an old job no label` (idle, null outcome → `{ short: '', line: '', live: false }`), plus `formatDuration` cases `0 → '0s'`, `59_999 → '59s'`, `72_000 → '1m 12s'`, `3_780_000 → '1h 3m'`.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/jobLabel.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `jobLabel.ts` and the store changes.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** (if asked): `feat: job labels and activity state in the renderer`

### Task 6: Status line, running steps and sidebar labels

**Files:**
- Modify: `src/renderer/src/components/JobView.tsx`, `Sidebar.tsx`, `StatusDot.tsx`
- Create: `src/renderer/src/components/StatusLine.tsx`, `src/renderer/src/state/useNow.ts`
- Modify: `src/renderer/src/styles/app.css`

**Interfaces:**
- Consumes: `jobLabel`, `formatDuration`, store `activities` (Task 5)
- Produces: `useNow(active: boolean, intervalMs = 1000): number` (ticks only while `active`; returns `Date.now()` otherwise); `StatusLine({ jobId })`.

- [ ] **Step 1: `StatusLine`** above the composer: while `label.live`, an animated `✻` + `label.line` + `formatDuration(now - job.turnStartedAt)` (omit the timer if `turnStartedAt` is null) + the Stop button (moved from the header). When not live and `lastOutcome` is set: `✓ Done in <duration>` (duration `job.updatedAt - job.turnStartedAt`), `Stopped` or `Failed`, static. Nothing otherwise. Remove the transcript's separate "Queued: waiting for a free slot." line (the status line says it).
- [ ] **Step 2: Running steps**: in `ToolCall`, prefix `⏺`; without a result show `⎿ running… <duration>` from when the row mounted (`useNow(!result)`), replacing the faint `…`.
- [ ] **Step 3: Sidebar**: after each job title, `<span className="job-label">{label.short}</span>` when non-empty; `StatusDot` `title`/`aria-label` use `label.line || 'Idle'`.
- [ ] **Step 4: CSS**: `.status-line` (row above composer, muted text, `✻` pulsing like `.dot-running`, no animation under reduced motion), `.job-label` (small muted text; `needs you` in `var(--approval)`, `failed` in `var(--failed)`).
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Try it in the app** (`npm run dev`): send a message, see `Thinking…` with a ticking timer within a second; a Bash step shows `running…` then settles; the turn ends as `✓ Done in …`; the sidebar says `working` then `done`; Stop gives `Stopped`; restart the app mid-turn and the job reads `stopped`.
- [ ] **Step 7: Update `AGENTS.md`**: one line under "Things that aren't obvious" on where activity comes from (normalizer → `JobManager`, transient) vs the stored `turnStartedAt`/`lastOutcome`.
- [ ] **Step 8: Commit** (if asked): `feat: live status line, running steps and sidebar job labels`
