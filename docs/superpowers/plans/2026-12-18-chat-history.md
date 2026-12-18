# Chat History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chats page listing every job with search and repo chips, sidebar repo clicks that open it filtered,
and sidebar job rows that show their project at a glance.

**Architecture:** Pure filtering and grouping in `src/renderer/src/state/history.ts` (unit tested, like
`state/home.ts`). A new `history` editor tab kind, a `historyFilter` in the Zustand store with `showHistory` /
`setHistoryFilter`, a `HistoryView` component, and sidebar changes. Renderer only: every job is already loaded
in the store (`jobs.list`), so no IPC or main-process change.

**Tech Stack:** React 19, Zustand, Vitest, plain CSS in `styles/app.css`.

**Spec:** `docs/superpowers/specs/2026-12-18-chat-history-design.md`

## Global Constraints

- Only jobs of visible projects (`s.projects`) and general projects (`s.generalProjects`); never hidden ones or
  the standup's.
- Search: case-insensitive; every whitespace-separated word must appear in title, project display name, branch
  (`job.worktree?.branch`) or Jira key.
- Groups, in order: `Today`, `Yesterday`, `This week`, `Earlier`; empty ones omitted; jobs newest `updatedAt`
  first.
- General projects display their folder name: the name without the leading `General · `.
- Style: single quotes, no semicolons, ~120 cols. Public repo: no work content in tests or copy.
- Don't call setState in effects; loads and focus come from event handlers or refs.

## Review Focus

- A query of only spaces behaves like an empty query (everything listed). → Task 1 test.
- A repo chip for a project that has no jobs left (all deleted) isn't offered; a selected `projectId` that's
  gone from the list shows "nothing matches", not a crash. → Task 1 tests.
- A job whose project isn't in the passed lists (hidden, standup) never appears, even with a matching query.
  → Task 1 test.
- Ctrl/Cmd+K while the Chats tab is already open focuses the search box again, rather than doing nothing.
  → Task 3 (focus on every `showHistory`, via a store counter).
- Clicking the same repo twice in the sidebar keeps the filter (no toggle-off surprise) and clears the
  search text. → Task 2 test.

---

### Task 1: History filtering and grouping

**Files:**
- Create: `src/renderer/src/state/history.ts`
- Test: `tests/renderer/history.test.ts`

**Interfaces:**
- Produces:
  - `export interface HistoryFilter { query: string; projectId: string | null }`
  - `export type HistoryGroupTitle = 'Today' | 'Yesterday' | 'This week' | 'Earlier'`
  - `export interface HistoryGroup { title: HistoryGroupTitle; jobs: Job[] }`
  - `export function projectDisplayName(project: Project | undefined): string` — `''` for undefined; strips a
    leading `General · `.
  - `export function historyGroups(jobs: Job[], projects: Project[], filter: HistoryFilter, now: number): HistoryGroup[]`
    — `projects` = visible + general lists.
  - `export function historyRepos(jobs: Job[], projects: Project[]): Project[]` — projects that have at least one
    job, ordered by their newest job's `updatedAt`, newest first.

- [ ] **Step 1: Write the failing tests** (use `fakeJob` from `tests/fixtures/index.ts`; build projects inline;
  pick `now` as a fixed local date, e.g. `new Date(2026, 11, 18, 15, 0).getTime()`)

  - `projectDisplayName`: `{ name: 'General · work' }` → `'work'`; `{ name: 'loom' }` → `'loom'`; undefined → `''`.
  - `historyGroups` with empty filter: jobs updated at 14:00 today, 20:00 yesterday, 3 days ago, 10 days ago →
    titles `['Today', 'Yesterday', 'This week', 'Earlier']`, one job each. A job at 00:30 today is `Today`.
  - Two jobs today → newest `updatedAt` first.
  - Job of project `hidden` (not in `projects`) → absent even when the query matches its title.
  - Query `'fix login'` matches title `'Fix the login page'`; `'FIX'` matches it too; `'fix signup'` doesn't.
  - Query matches project display name (`'work'` for `General · work`), `worktree.branch`
    (`'abc-12-retry'` matched by `'retry'`) and `jiraKey` (`'ABC-12'` matched by `'abc-12'`); `'general'` does
    NOT match a general project's job (display name only).
  - Query `'   '` → same as empty.
  - `projectId: 'p2'` → only p2's jobs; `projectId: 'gone'` → `[]`.
  - Query + projectId combine (both must hold).
  - `historyRepos`: p1 (job at 5), p2 (job at 9), p3 (no jobs) → `[p2, p1]`.

- [ ] **Step 2: Run to verify it fails**

  Run: `npx vitest run tests/renderer/history.test.ts`
  Expected: FAIL, cannot resolve `../../src/renderer/src/state/history` (match the import style of
  `tests/renderer/home.test.ts`).

- [ ] **Step 3: Implement `history.ts`**

  Group boundaries from local midnight: `startOfToday = new Date(now).setHours(0, 0, 0, 0)`;
  `Yesterday` = `[startOfToday − 1 day, startOfToday)`; `This week` = `[startOfToday − 6 days, startOfToday − 1 day)`;
  older = `Earlier`. Use `new Date(...).setDate(d - n)` rather than subtracting ms, so DST days stay right.

- [ ] **Step 4: Run to verify it passes**

  Run: `npx vitest run tests/renderer/history.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

  `git add src/renderer/src/state/history.ts tests/renderer/history.test.ts && git commit -m "Filter and group jobs for the Chats page"`

---

### Task 2: History tab and store actions

**Files:**
- Modify: `src/renderer/src/state/editors.ts` (`EditorTab`, `tabKey`, `tabName`)
- Modify: `src/renderer/src/state/store.ts`
- Test: `tests/renderer/editors.test.ts`, `tests/renderer/store.test.ts`

**Interfaces:**
- Consumes: `HistoryFilter` from Task 1.
- Produces:
  - `EditorTab` gains `| { kind: 'history' }`; `tabKey` → `'history'`; `tabName` → `'Chats'`.
  - Store state: `historyFilter: HistoryFilter` (initial `{ query: '', projectId: null }`),
    `historyFocus: number` (initial `0`, bumped on every `showHistory`, read by the view to focus its input).
  - Store actions: `showHistory(projectId?: string | null): void` — opens/activates the `history` tab via
    `showTab`, bumps `historyFocus`; when `projectId` is passed (including `null`) sets
    `historyFilter = { query: '', projectId }`; when omitted keeps the current filter.
    `setHistoryFilter(patch: Partial<HistoryFilter>): void`.

- [ ] **Step 1: Write the failing tests**

  - editors: `tabKey({ kind: 'history' })` is `'history'`; `windowTitle({ kind: 'history' }, () => undefined)` is
    `'Chats — Loom'`.
  - store, new `describe('store history')`:
    - `showHistory()` → `tabs` contains `{ kind: 'history' }`, `activeTab === 'history'`, `homeOpen === false`,
      `historyFocus` incremented by 1.
    - `setHistoryFilter({ query: 'abc' })` then `showHistory('p1')` → filter `{ query: '', projectId: 'p1' }`.
    - `showHistory('p1')` twice → filter still `{ query: '', projectId: 'p1' }`, one history tab.
    - `setHistoryFilter({ projectId: 'p2' })` then `showHistory()` → filter keeps `projectId: 'p2'`.

- [ ] **Step 2: Run to verify they fail**

  Run: `npx vitest run tests/renderer/editors.test.ts tests/renderer/store.test.ts` — Expected: FAIL on the new
  tests; `npm run typecheck` fails on the non-exhaustive switches until Step 3.

- [ ] **Step 3: Implement** the tab kind (add `history` wherever `repos` is handled in `editors.ts`), the state,
  the actions in `LoomState` and the store body (next to `showRepos`). `EditorArea.tsx`'s exhaustive switches
  will need `history`: render a placeholder `null` here; Task 3 fills it in.

- [ ] **Step 4: Run to verify they pass**

  Run: `npx vitest run tests/renderer && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit**

  `git commit -m "Add the history tab and its filter to the store"` (the four files).

---

### Task 3: Chats page, sidebar entry and Ctrl/Cmd+K

**Files:**
- Create: `src/renderer/src/components/HistoryView.tsx`
- Modify: `src/renderer/src/components/EditorArea.tsx` (tab label `Chats`, content `<HistoryView />`)
- Modify: `src/renderer/src/components/AppSidebar.tsx` (nav button, repo click)
- Modify: `src/renderer/src/components/App.tsx` (`useShortcuts`)
- Modify: `src/renderer/src/styles/app.css`

**Interfaces:**
- Consumes: Task 1 (`historyGroups`, `historyRepos`, `projectDisplayName`), Task 2 (`historyFilter`,
  `historyFocus`, `showHistory`, `setHistoryFilter`), existing `projectColour`, `StatusDot`, `timeAgo`, `useNow`,
  `openJob`.

- [ ] **Step 1: Build `HistoryView`**

  - Search `<input type="search">`, placeholder `Search chats by title, repo, branch or Jira key`, value
    `historyFilter.query`, `onChange` → `setHistoryFilter({ query })`. Focus it from a `useEffect` keyed on
    `historyFocus` via a ref (`ref.current?.focus()`, no setState). Escape with text clears it.
  - Chips: `All` + `historyRepos(...)`, each a button with `aria-pressed`, the project colour as a swatch, label
    `projectDisplayName`. Click sets `projectId` (`All` → `null`).
  - Groups: `<h2>` per `HistoryGroup.title`, rows as buttons: colour bar (`--repo-colour`), project display name
    (bold), title, branch or Jira key (Jira key first when both), `StatusDot`, `timeAgo(new Date(updatedAt).toISOString(), now)`
    with `title` = full local date. Click → `openJob(job.id)`.
  - Empty states: no jobs at all → `No chats yet. Start one with New job.`; filtered to nothing →
    `Nothing matches "<query>".` (or `No chats in <repo>.` with no query).
  - `useMemo` over `jobs`, `[...projects, ...generalProjects]`, filter, `now` (`useNow(60_000)`).

- [ ] **Step 2: Wire it**

  - `EditorArea`: label `Chats` beside Board/Watch/Repos; content `<HistoryView />`.
  - `AppSidebar`: nav button `Chats` after `Repos`, `on` when `!homeOpen && activeTab === 'history'`, click →
    `showHistory()`. Repo row click → `showHistory(project.id)`; update its `title` to
    `All chats in <name>`. The `+` button unchanged.
  - `App.tsx` `useShortcuts`: `key === 'k' && !event.shiftKey && !event.altKey` → `showHistory()`. Update the
    doc comment.
  - CSS: page padding and max width like `ReposView`; chips wrap; rows full width with hover like `.app-job`.
    Use theme variables only (all four themes must read correctly).

- [ ] **Step 3: Verify**

  Run: `npm run typecheck && npm run lint && npm test` — Expected: all pass.
  Then `npm run dev`: open Chats from the sidebar and with Cmd+K (again while open: focus returns to the box),
  type part of an old title, pick a repo chip, click a row (it opens and a message resumes it), click a repo in
  the sidebar (Chats filtered to it). Check Dark Modern and one other theme.

- [ ] **Step 4: Commit**

  `git commit -m "Add the Chats page: every job with search and repo chips"` (the five files).

---

### Task 4: Project at a glance on sidebar job rows

**Files:**
- Modify: `src/renderer/src/components/AppSidebar.tsx` (`JobRow`)
- Modify: `src/renderer/src/styles/app.css`

**Interfaces:**
- Consumes: `projectDisplayName` (Task 1), `projectColour`.

- [ ] **Step 1: Change `JobRow`**: `style={{ '--repo-colour': projectColour(job.projectId) }}`; a left colour bar
  (CSS `box-shadow: inset 2px 0 0 var(--repo-colour)` or a pseudo-element, matching `.app-repo-swatch`'s colour);
  second line = `<span className="app-job-repo">{projectDisplayName(project)}</span>` then `· {label.short}`.
  `.app-job-repo` uses `var(--repo-colour)` and a heavier weight. Applies to all three groups.

- [ ] **Step 2: Verify**

  Run: `npm run typecheck && npm run lint && npm test` — PASS. In `npm run dev`: Recent rows show a coloured bar
  and repo name matching the repo list's swatch; a general chat shows its folder name; the active row's
  highlight still reads in all four themes.

- [ ] **Step 3: Commit**

  `git commit -m "Show each job row's project colour and name in the sidebar"`

---

### Task 5: Document it

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1:** In the **Layout** bullet: sidebar nav gains Chats; a sidebar repo click opens Chats filtered to
  it (the `+` starts a new chat; Repos' Chat still opens the latest job); job rows carry the project colour and
  name. Add a short **Chats** entry: `history` tab, `state/history.ts` (`historyGroups`, `historyRepos`,
  `projectDisplayName`), search fields, groups, Ctrl/Cmd+K, `historyFocus`. Add `history` to the **Editor tabs**
  list.

- [ ] **Step 2: Commit** `git commit -m "Document the Chats page" -- AGENTS.md`
