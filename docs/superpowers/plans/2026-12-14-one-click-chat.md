# One-click Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a repo opens its latest conversation, or an empty chat that becomes a job on the first message.

**Architecture:** A new editor tab kind `chat` (per project) plus pure helpers in `state/editors.ts`; store actions `openProjectChat` and `startChat`; a `DraftChat` component reusing the conversation layout.

**Tech Stack:** React 19 + Zustand renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-one-click-chat-design.md`

## Global Constraints

- No job is stored until the first message is sent.
- Chats started this way: `kind: 'chat'`, no `branch`, no `skill`, no `title` (the job manager names it from the message).
- The arrow beside a repo name only folds/unfolds; the name opens the conversation.
- Local behaviour of everything else unchanged; style: single quotes, no semicolons, ~120 cols.

## Review Focus

- A repo whose only jobs were deleted: opens an empty chat, not a stale tab (Task 1 `latestJobId` with no jobs → null).
- Sending fails (e.g. a stopped Coder workspace): the typed text stays and the error shows (Task 2, checked in the app).
- Clicking a repo twice: one chat tab, not two (Task 1 `tabKey` per project).

---

### Task 1: Tab kind and helpers

**Files:**
- Modify: `src/renderer/src/state/editors.ts`
- Test: `tests/renderer/editors.test.ts`

**Interfaces:**
- Produces: `EditorTab` gains `{ kind: 'chat'; projectId: string }`; `tabKey` → `chat:<projectId>`; `tabScope` → `{ kind: 'project', id: projectId }`; `windowTitle` → `New chat — Loom`; `latestJobId(jobs: Job[], projectId: string): string | null` (highest `updatedAt` among that project's jobs).

- [ ] **Step 1: Write failing tests** — `tabKey({ kind: 'chat', projectId: 'p1' })` is `chat:p1`; its `tabScope` is the project scope; `windowTitle` of it is `New chat — Loom`; `latestJobId` picks the most recently updated job of the project, ignores other projects, and returns null with none.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/editors.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.

### Task 2: Store actions, DraftChat, Jobs view click

**Files:**
- Create: `src/renderer/src/components/DraftChat.tsx`
- Modify: `src/renderer/src/state/store.ts`, `src/renderer/src/components/EditorArea.tsx`, `src/renderer/src/components/JobsView.tsx`, `src/renderer/src/components/JobView.tsx` (share the composer)

**Interfaces:**
- Consumes: Task 1.
- Produces: `openProjectChat(projectId)` (selectProject, then `openJob(latest)` or show the `chat` tab); `startChat(projectId, text): Promise<void>` (`jobs.create({ projectId, kind: 'chat', prompt: text })`, close the chat tab, open the job; rejects on failure).

- [ ] **Step 1: Implement** the actions, a `Composer` that takes `onSend` (used by JobView and DraftChat; DraftChat autofocuses and keeps text on failure, showing the error), the EditorArea tab label/content, and the Jobs view: name click → `openProjectChat` and unfold; the arrow is its own button that only folds.
- [ ] **Step 2: Run** `npm test && npm run typecheck && npm run lint && npm run build` — Expected: all pass.
- [ ] **Step 3: Verify in the app** with the scratch driver: click a repo with jobs → its latest conversation; click a repo without jobs → "New chat" tab with focus in the box; click twice → one tab.
- [ ] **Step 4: Commit and push** (owner asked to push when done).
