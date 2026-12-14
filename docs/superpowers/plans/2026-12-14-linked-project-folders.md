# Linked Project Folders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Link a parent folder once; every git repo directly inside it becomes a project, kept in sync at startup and on window focus.

**Architecture:** A `RepoScanner` lists repo folders under a root; `ProjectStore` owns roots, the `root_id`/`hidden` columns and the sync rules; `LoomServices` runs scans (throttled) and emits a `projects` event when something changed; the renderer groups projects by root in the Jobs view.

**Tech Stack:** Electron 45 main (`node:sqlite`, `node:fs`), React 19 + Zustand renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-linked-project-folders-design.md`

## Global Constraints

- Only direct children of a root; skip names starting with `.`; a repo is a folder with a `.git` entry (folder or file). No git process.
- A scan never deletes a project that has jobs.
- Rescans within 2000 ms of the previous one are skipped.
- `projects` event only when the visible lists changed.
- Removing a root's project hides it; removing a hand-added project deletes it (as today).
- Style: single quotes, no semicolons, ~120 cols; tests mirror `src/` under `tests/`.

## Review Focus

- A root path that no longer exists (unplugged drive): scan skips it, projects stay. Test in Task 1 (`listRepos` → `null`) and Task 2 (sync not run).
- A repo hand-added before its parent was linked: adopted, same id, jobs kept. Test in Task 2.
- The same repo path reached from two linked roots (`C:\repos` and later `C:\repos\..\repos` style duplicates, or overlapping links): one project, owned by the root that synced last, never a duplicate row. Test in Task 2: syncing root B with a path root A owns moves it to B; `list()` length unchanged.
- Linking the same parent twice, or linking a folder that is itself a repo's parent and also a hand-added project: returns the existing root, no duplicates. Test in Task 2.
- Focus storms: many focus events in a row cause one scan. Test in Task 3.

---

### Task 1: RepoScanner

**Files:**
- Create: `src/main/projects/RepoScanner.ts`
- Test: `tests/main/projects/RepoScanner.test.ts`

**Interfaces:**
- Produces: `class RepoScanner { listRepos(root: string): Promise<string[] | null> }` — absolute paths of child repo folders sorted by name; `null` when `root` is missing or not a folder.

- [ ] **Step 1: Write the failing tests** (real temp folders via `mkdtempSync(join(tmpdir(), 'loom-scan-'))`)
  - `lists child folders that have a .git folder or file, sorted`: children `b` (`.git/` dir), `a` (`.git` file), `plain` (no `.git`), `.hidden` (with `.git/`), file `notes.txt` → `[join(root,'a'), join(root,'b')]`.
  - `returns null for a missing root`: `listRepos(join(root, 'nope'))` → `null`.
  - `returns null when the root is a file`.
- [ ] **Step 2: Run** `npx vitest run tests/main/projects/RepoScanner.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** with `readdir(root, { withFileTypes: true })` (catch → `null`), then `existsSync`-style `stat(join(dir, '.git'))` per directory (catch → not a repo). Do not follow symlinked children.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/main/projects/RepoScanner.ts tests/main/projects/RepoScanner.test.ts && git commit -m "Add RepoScanner for linked project folders"`

### Task 2: Roots, hidden projects and sync in ProjectStore

**Files:**
- Modify: `src/main/db/LoomDatabase.ts` (append one migration)
- Modify: `src/main/projects/ProjectStore.ts`
- Modify: `src/shared/models.ts`
- Test: `tests/main/projects/ProjectStore.test.ts`, `tests/main/db/*` if a migration test lists versions

**Interfaces:**
- Consumes: nothing from Task 1 (sync takes paths, so it stays fs-free).
- Produces:
  - Migration: `CREATE TABLE project_roots (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL); ALTER TABLE projects ADD COLUMN root_id TEXT REFERENCES project_roots(id) ON DELETE SET NULL; ALTER TABLE projects ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;`
  - `models.ts`: `Project` gains `rootId: string | null`; new `export interface ProjectRoot { id: string; name: string; path: string; hiddenCount: number }`; `export interface ProjectLists { projects: Project[]; roots: ProjectRoot[] }`.
  - `ProjectStore`:
    - `list(): Project[]` — visible only (`hidden = 0`).
    - `roots(): ProjectRoot[]` — by name, case-insensitive, with `hiddenCount`.
    - `getRoot(id: string): ProjectRoot | null`
    - `addRoot(path: string): ProjectRoot` — existing root for the same path is returned.
    - `sync(rootId: string, repoPaths: string[], hasJobs: (projectId: string) => boolean): boolean` — returns whether anything visible changed. Rules: new path → insert with `root_id`; existing project with that path (any root or none) → set `root_id`, keep `hidden`; project of this root whose path is not in `repoPaths` → delete if `!hasJobs`, else keep.
    - `hide(id: string): void`, `showHidden(rootId: string): void`
    - `removeRoot(rootId: string, hasJobs: (projectId: string) => boolean): void` — delete its projects without jobs (hidden or not), set the rest `root_id = NULL, hidden = 0`, delete the root. One transaction.

- [ ] **Step 1: Write the failing tests** in `ProjectStore.test.ts` (`memoryDatabase()`, plain path strings):
  - `adds a root once per path` → `addRoot('/r')` twice gives the same id; `roots()` length 1, name `'r'`.
  - `sync adds new repos under the root` → `sync(root.id, ['/r/a','/r/b'], () => false)` returns `true`; `list()` names `['a','b']`, each `rootId === root.id`; second identical sync returns `false`.
  - `sync adopts a hand-added project with the same path` → `add('/r/a')` first; after sync, same id, `rootId` set.
  - `sync drops vanished repos without jobs and keeps ones with jobs` → sync `['/r/a','/r/b']`, then `sync(root.id, ['/r/a'], (id) => id === b.id)` keeps `b`; with `() => false` removes it.
  - `a path already owned by another root moves to the root that syncs it` → roots `/r` and `/s`; sync `/r` with `['/x/a']`, then `/s` with `['/x/a']` → one project, `rootId === s.id`.
  - `hidden repos stay hidden through syncs and come back with showHidden` → `hide(a.id)`; sync again; `list()` lacks `a`; `roots()[0].hiddenCount === 1`; `showHidden(root.id)` brings it back.
  - `removeRoot keeps projects with jobs as standalone, visible` → hidden `a` with jobs and `b` without; after `removeRoot`, `list()` is `[a]` with `rootId: null`; `roots()` empty.
  - Existing tests: `toMatchObject`/`toEqual` on projects now include `rootId: null`.
- [ ] **Step 2: Run** `npx vitest run tests/main/projects tests/main/db` — Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the methods above; `toProject` maps `root_id`.
- [ ] **Step 4: Run** `npx vitest run tests/main` and `npm run typecheck` — Expected: PASS (fix any `Project` literals in tests/fixtures that now need `rootId`).
- [ ] **Step 5: Commit** `git commit -m "Store linked project folders and hidden projects"`

### Task 3: Services, IPC and focus rescans

**Files:**
- Modify: `src/main/LoomServices.ts`, `src/main/index.ts`, `src/shared/ipc.ts`, `src/shared/models.ts` (event), `src/preload/index.ts`
- Test: `tests/main/LoomServices.test.ts`

**Interfaces:**
- Consumes: `RepoScanner.listRepos`, `ProjectStore.{addRoot,sync,hide,showHidden,removeRoot,roots,list}`.
- Produces:
  - `LoomEvent` gains `{ type: 'projects'; lists: ProjectLists }`.
  - IPC (`LoomApi.projects`): `list(): Promise<ProjectLists>` (changed), `linkRoot(): Promise<ProjectRoot | null>`, `unlinkRoot(rootId: string): Promise<void>`, `rescan(): Promise<void>`, `showHidden(rootId: string): Promise<void>`. Add the four new channels to `INVOKE_CHANNELS` and preload.
  - `projects.remove(projectId)`: project with `rootId` → `hide` + emit; otherwise current behaviour.
  - `LoomServices.rescan(force = false): Promise<void>` — public; skips when `!force` and the last scan began < 2000 ms ago (clock injectable through `LoomServicesOptions.now?: () => number`, default `Date.now`); for each root, `listRepos` (null → skip), `sync`; emits `projects` once if any sync returned `true`. The `linkRoot`, `unlinkRoot`, `showHidden` and `rescan` IPC handlers call `rescan(true)` where a scan is needed and then emit `projects` themselves, so the renderer always gets the fresh lists.
  - `LoomServicesOptions.scanner?: RepoScanner` (default `new RepoScanner()`).
  - `index.ts`: after `createServices`, `void services.rescan(true)`; in `createWindow`, `window.on('focus', () => void this.services?.rescan())`.
  - `hasJobs(projectId)` = `this.jobs.list().some((job) => job.projectId === projectId)`.

- [ ] **Step 1: Write the failing tests** in `LoomServices.test.ts` (temp root with `tempRepo`-style child repos, or a fake `scanner` returning fixed paths; fake host `pickFolder` returns the root):
  - `links a folder and lists its repos as projects` → `linkRoot()` → `list()` has the repos with `rootId`; host got one `projects` event.
  - `rescan emits only when something changed` → after linking, `services.rescan(true)` with the same scanner output adds no `projects` event; after the scanner returns one more repo, it adds exactly one. (`force` only bypasses the throttle; the IPC handlers emit unconditionally themselves.)
  - `rescans within 2 s are skipped` → injected clock; three `rescan()` calls at t=0, 500, 1500 → scanner called once; at 2500 → twice.
  - `skips a root that is missing` → scanner returns `null`; projects unchanged, no event.
  - `removing a linked repo hides it and keeps its jobs` → create a job in it, `projects.remove` → `jobs.list()` still has the job; `list().projects` lacks it.
- [ ] **Step 2: Run** `npx vitest run tests/main/LoomServices.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the handlers, `rescan`, event, preload and `index.ts` wiring.
- [ ] **Step 4: Run** `npx vitest run tests/main && npm run typecheck` — Expected: PASS (renderer type errors from `projects.list()` are fixed in Task 4; if typecheck fails only in `src/renderer`, continue).
- [ ] **Step 5: Commit** `git commit -m "Rescan linked folders at startup and on focus"`

### Task 4: Renderer — roots in the Jobs view

**Files:**
- Modify: `src/renderer/src/state/store.ts`, `src/renderer/src/components/JobsView.tsx`, `src/renderer/src/components/PrimarySideBar.tsx`, `src/renderer/src/components/Icons.tsx` (one "link folder" icon), `src/renderer/src/styles/app.css`, `AGENTS.md`

**Interfaces:**
- Consumes: Task 3 IPC and `projects` event; `ProjectRoot`, `ProjectLists`.
- Produces (store): `roots: ProjectRoot[]`; `linkRoot(): Promise<void>`, `unlinkRoot(rootId: string): Promise<void>`, `rescanProjects(): Promise<void>`, `showHiddenProjects(rootId: string): Promise<void>`; `init` and `addProject` use `list()`'s `{ projects, roots }`; `apply` handles `projects` by replacing both lists, closing tabs of projects that disappeared (reuse the `removeProject` tab-closing logic as a helper).

- [ ] **Step 1: Implement** the store changes; `npm run typecheck` — Expected: PASS.
- [ ] **Step 2: Implement** the Jobs view: one `RootSection` per root (chevron, name with path as title, actions: refresh → `rescanProjects`, "Show N hidden" button when `hiddenCount > 0`, unlink via `ConfirmButton` "Unlink?"); its projects reuse `ProjectGroup` with an `initiallyOpen={jobs.length > 0}` prop and a remove button labelled `Hide?`; hand-added projects under a "Projects" section label shown only when roots exist. Side bar header: a "Link a folder of repos" icon button next to "Add project". Empty state offers both.
- [ ] **Step 3: Verify in the app** with the scratch driver: link `C:/repos`-like temp folder containing two repos → both listed under the root; `mkdir` + `.git` a third, focus the window → it appears; hide one → "Show 1 hidden" appears.
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run build` — Expected: all pass.
- [ ] **Step 5: Update AGENTS.md** with one bullet: linked folders (`project_roots`, `root_id`, `hidden`), scan rules, triggers and the 2 s throttle.
- [ ] **Step 6: Commit** `git commit -m "Show linked folders of repos in the Jobs view"`
