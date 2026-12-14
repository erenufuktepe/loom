# Start Working Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One click on a To Do Jira card starts a job on its own branch in the remembered repo, opens it, and moves the card to In Progress.

**Architecture:** `JiraService.moveToInProgress(key)` (main) finds and applies a transition through the Atlassian MCP server; IPC `jira.moveToInProgress`. The renderer's `startWorking(card)` creates the job with the existing `jobs.create` (branch from `branchName`, `cardPrompt`, `jiraKey`, current `draftChoices`), opens it, then asks main to move the card, showing any error on the card.

**Tech Stack:** Electron main + `@modelcontextprotocol/sdk` client to Atlassian, React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-start-working-design.md`

## Global Constraints

- The job is created first; the card is moved only after the job exists. A failed job leaves the card untouched.
- Only To Do cards (`stage === 'todo'`) get the button; In Progress cards keep today's click (pre-filled form).
- No remembered repo for the card's Jira project (`suggestedProjectId` missing or not a known project) → today's pre-filled New job form instead.
- The transition is the first one whose target status category is In Progress (`indeterminate`), not one matched by name.
- Branch: `branchName(\`${card.key} ${card.summary}\`)`; an existing branch is reused (today's worktree behaviour).
- Error copy on the card: job failure → the error; move failure → `Started, but couldn't move it to In Progress: <reason>`.
- No real Jira or Claude calls in tests or checks. Style: single quotes, no semicolons, ~120 cols; tests mirror `src/` under `tests/`.

## Review Focus

- A card whose workflow has no transition into In Progress (e.g. needs an intermediate step): a clear "couldn't move" message, job still started (Task 1 test).
- Clicking Start working twice quickly: one job, not two (Task 1 renderer guard + test of the pure helper if any).
- The card disappears from To Do after the move: the button's row must not throw when it re-renders as an In Progress card (Task 1, checked in the app with stubbed cards if possible).
- Expired Jira sign-in during the move: the existing sign-out path, and the job stays (Task 1 test).

---

### Task 1: Start working end to end

**Files:**
- Modify: `src/main/jira/JiraService.ts`, `src/main/jira/JiraResultParser.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/LoomServices.ts`, `src/renderer/src/state/store.ts`, `src/renderer/src/components/JiraPanel.tsx`, `src/renderer/src/styles/app.css`, `AGENTS.md`
- Test: `tests/main/jira/JiraService.test.ts`, `tests/main/jira/JiraResultParser.test.ts`, renderer tests for any pure helper

**Interfaces:**
- `JiraResultParser.transitions(result: unknown): { id: string; name: string; category: string | null }[]` (search for shapes, as the rest of the parser does; category from `to.statusCategory.key`).
- `JiraService.moveToInProgress(key: string): Promise<void>` — `getTransitionsForJiraIssue` then `transitionJiraIssue` with the first `indeterminate` one (confirm the tool and argument names against the server's tool list at runtime; the MCP client is `AtlassianMcpClient`; if the names differ, discover them via the client's tool listing and keep the names in one constant). No suitable transition → throws `There's no step from <status> to In Progress for <key>.`; sign-in errors follow the existing `cards()` handling. Invalidates the card cache so the next `cards()` refetches.
- IPC: `jira.moveToInProgress(key: string): Promise<void>`.
- Store: `startWorking(card: JiraCard): Promise<void>` and `cardErrors: Record<cardKey, string>`; a per-card in-flight guard so a second click does nothing.

- [ ] Step 1: failing tests: parser reads transitions from a made-up MCP result; `moveToInProgress` picks the In Progress category transition (not the first one), throws the no-step message, signs out on 401, and empties the cache; the store helper chooses form vs one-click by remembered repo (pure helper).
- [ ] Step 2: run, watch fail; implement; `npm test && npm run typecheck && npm run lint && npm run build`.
- [ ] Step 3: app check with the scratch driver if Jira can be stubbed; otherwise state what was checked.
- [ ] Step 4: AGENTS.md line; commit.
