# Standup Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Standup section in the right panel that lists the last working day's Claude Code sessions (this computer +
running Coder workspaces) and PRs, and drafts a copyable "Yesterday / Today" update with one Claude call.

**Architecture:** Main process gathers facts (`StandupService`: transcripts through each `Machine`, PRs through `gh`),
caches the last result, and on request asks Claude once (no tools, `persistSession: false`) through the SDK `query`.
Renderer shows the list, an editable draft, Copy and an editable Style text stored in `SettingsStore`.

**Tech Stack:** Electron main + `@anthropic-ai/claude-agent-sdk` `query`, `gh` CLI, React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-standup-design.md`

## Global Constraints

- Public repo: no team names, channel names, ticket keys or real posts in code, tests or defaults. Test data uses
  `acme/app`, `ABC-1`.
- A stopped workspace is never started: only `MachineRegistry.tools(hostId)` is used (it refuses non-running ones).
- Loom posts nothing anywhere. Claude runs only on Write update.
- The draft call must not leave a session behind: `persistSession: false`, `tools: []`, `maxTurns: 1`,
  `settingSources: []`, model `'haiku'`.
- Style: single quotes, no semicolons, ~120 cols. New IPC = `LoomApi` + `INVOKE_CHANNELS` + preload + `handlers()`.

## Review Focus

1. Transcript lines that are tool results, `isMeta`, sidechain, or slash-command wrappers (`<command-…>`,
   `<local-command-…>`) must not show up as "prompts" — they'd fill the draft with noise. (Task 2 test.)
2. Window on Monday / Sunday / Saturday must reach back to Friday 00:00 local, not "24 hours". (Task 1 test.)
3. One workspace failing (stopped, unreachable, no `~/.claude/projects`) must not fail the whole list; it shows as
   skipped with a reason, the rest still loads. (Task 4 test.)
4. `gh` missing / logged out must leave the session list working, with a note for PRs. (Task 3 + Task 4 tests.)
5. Huge transcripts (> 4 MB) must not be read whole over SSH. (Task 4 test: remote uses `tail -c`.)

---

### Task 1: Shared types and the window

**Files:**
- Modify: `src/shared/models.ts`
- Create: `src/shared/standup.ts`
- Test: `tests/shared/standup.test.ts`

**Interfaces:**
- Produces (models.ts):
  ```ts
  export interface StandupSession {
    hostId: string | null      // null = this computer
    hostLabel: string | null   // workspace label, null locally
    sessionId: string
    folder: string             // cwd from the transcript
    branch: string | null      // last gitBranch seen
    title: string | null
    prompts: string[]          // user prompts inside the window, oldest first
    lastReply: string | null   // last assistant text inside the window
    lastActiveAt: number       // ms, last timestamp inside the window
  }
  export interface StandupPullRequest { repo: string; number: number; title: string; url: string; event: 'merged' | 'opened' | 'reviewed' }
  export interface StandupActivity {
    since: number
    sessions: StandupSession[]            // newest first
    pullRequests: StandupPullRequest[]
    githubNote: string | null             // why PRs are missing (gh missing / logged out / error)
    skipped: { label: string; reason: string }[]
  }
  export type StandupDraft = { ok: true; text: string } | { ok: false; message: string }
  ```
- Produces (standup.ts): `standupSince(now: Date): Date` (local midnight of the last working day),
  `sinceLabel(since: Date, now: Date): string`, `DEFAULT_STANDUP_STYLE: string`.

- [ ] **Step 1: Write the failing tests**

```ts
it('goes back to Friday on Monday, Saturday and Sunday', () => {
  for (const day of ['2026-12-14T09:00', '2026-12-12T09:00', '2026-12-13T09:00'])
    expect(standupSince(new Date(day))).toEqual(new Date('2026-12-11T00:00'))
})
it('goes back one day midweek', () => expect(standupSince(new Date('2026-12-16T09:00'))).toEqual(new Date('2026-12-15T00:00')))
it('labels the window', () => {
  expect(sinceLabel(new Date('2026-12-15T00:00'), new Date('2026-12-16T09:00'))).toBe('Since yesterday')
  expect(sinceLabel(new Date('2026-12-11T00:00'), new Date('2026-12-14T09:00'))).toBe('Since Fri')
})
```

- [ ] **Step 2: Run** `npx vitest run tests/shared/standup.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement.** `DEFAULT_STANDUP_STYLE` is neutral copy:
  `'*Yesterday*\n• What got done, one line each: ticket key if any, PR number and what happened to it.\n*Today*\n• What comes next.\n*Roadblocks*\n• Only if there are any.'`
- [ ] **Step 4: Run** the test — expect PASS. `npm run typecheck` clean.
- [ ] **Step 5: Commit** `git commit -m "Add standup window and types"` (with the attribution trailer).

---

### Task 2: Transcript digest

**Files:**
- Create: `src/main/standup/transcriptDigest.ts`
- Modify: `src/main/agent/SessionTitles.ts` (export `transcriptTitles`)
- Test: `tests/main/standup/transcriptDigest.test.ts`

**Interfaces:**
- Consumes: `transcriptTitles(text)` from `SessionTitles.ts` (now exported).
- Produces: `digestTranscript(text: string, since: number): Omit<StandupSession, 'hostId' | 'hostLabel' | 'sessionId'> | null`
  and caps `MAX_PROMPTS = 12`, `PROMPT_CHARS = 300`, `REPLY_CHARS = 600`.

Rules: parse line by line, skip lines that don't parse. Only `type` `user`/`assistant` lines with `timestamp >= since`
count. A user prompt is `message.content` as a string, or its `text` blocks, from a line that is not `isMeta`, not
`isSidechain`, and whose text doesn't start with `<` (command wrappers, caveats); tool-result blocks never count.
`lastReply` = text blocks of the last assistant line in the window (thinking/tool_use ignored). `folder` = last `cwd`,
`branch` = last `gitBranch`. Title = `customTitle ?? aiTitle`. Return null when the window has no prompt and no reply.
Prompts keep the latest `MAX_PROMPTS`, each cut to `PROMPT_CHARS` with `…`.

- [ ] **Step 1: Write failing tests** — build lines with a helper `line(type, timestamp, content, extra?)`:
  - `'keeps prompts and the last reply inside the window'`: one prompt before `since`, two after, two assistant text
    lines after → `prompts` equals the two later texts, `lastReply` the last text, `lastActiveAt` the last timestamp,
    `folder`/`branch` from the lines.
  - `'skips meta, sidechain, command wrappers and tool results'`: each of those as a user line → `prompts: []`.
  - `'uses the custom title over the AI title'`.
  - `'returns null when nothing happened in the window'`.
  - `'cuts long prompts and keeps the latest ones'`: 15 prompts of 400 chars → 12 prompts, each 301 chars ending `…`.
  - `'ignores a cut-off first line'`: text starting mid-JSON still digests.
- [ ] **Step 2: Run** `npx vitest run tests/main/standup` — FAIL.
- [ ] **Step 3: Implement** `digestTranscript` as above.
- [ ] **Step 4: Run** — PASS; `npx vitest run tests/main/agent/SessionTitles.test.ts` still PASS.
- [ ] **Step 5: Commit** `"Digest Claude Code transcripts for the standup"`.

---

### Task 3: PR activity from gh

**Files:**
- Modify: `src/main/github/GitHubService.ts`
- Test: `tests/main/github/GitHubService.test.ts`

**Interfaces:**
- Produces: `GitHubService.activity(since: Date): Promise<{ pullRequests: StandupPullRequest[]; note: string | null }>`

Three searches, any state, `--limit=50`, `--json=number,title,url,repository`, date = local `YYYY-MM-DD` of `since`:
merged = `['--author=@me', '--merged-at=>=DATE']`; opened = `['--author=@me', '--created=>=DATE']`;
reviewed = `['--reviewed-by=@me', '--updated=>=DATE']` with query `['-author:@me']`. Output order merged, opened,
reviewed; a URL already listed as merged is dropped from opened. Failures map through the existing `unavailable()` and
return `{ pullRequests: [], note: message }`. Reuse `search` by giving it an optional state/fields argument rather than
duplicating it.

- [ ] **Step 1: Failing tests:** `'lists merged, opened and reviewed PRs since the date'` (asserts the three arg lists
  contain `--merged-at=>=2026-12-11`, `--created=>=2026-12-11`, `--updated=>=2026-12-11` and no `--state=open`, and
  the event of each result); `'drops an opened PR that also merged'`; `'returns a note when gh is missing'`
  (`CommandError` with `missing`) → note `'Install the GitHub CLI (gh) to see your pull requests.'`.
- [ ] **Step 2: Run** `npx vitest run tests/main/github` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS (existing tests too).
- [ ] **Step 5: Commit** `"List the PRs merged, opened and reviewed since a date"`.

---

### Task 4: StandupService (gather + cache)

**Files:**
- Create: `src/main/standup/StandupService.ts`
- Test: `tests/main/standup/StandupService.test.ts`

**Interfaces:**
- Consumes: `digestTranscript`, `GitHubService.activity`, `standupSince`, `MachineRegistry.tools`, `HostStore.list`,
  `WorkspaceStoppedError`, `Machine`.
- Produces:
  ```ts
  export interface StandupDeps {
    machines: Pick<MachineRegistry, 'tools'>
    hosts: Pick<HostStore, 'list'>
    github: Pick<GitHubService, 'activity'>
    writer: Pick<StandupWriter, 'write'>        // Task 5
    settings: SettingsStore
    now?: () => number
  }
  export class StandupService {
    activity(): Promise<StandupActivity>        // gathers, caches as last
    write(inProgress: string[]): Promise<StandupDraft>  // uses cached activity, gathers if none
    style(): string                              // settings 'standup.style' ?? DEFAULT_STANDUP_STYLE
    setStyle(text: string): void                 // empty/whitespace deletes the key
  }
  ```

Finding transcripts, per machine, in `<home>/.claude/projects/<folder>/<id>.jsonl` (top-level files of each folder
only; subfolders hold subagent transcripts):
- this computer (`machine.hostId === null`): `readdir` + `stat`, keep `mtimeMs >= since`.
- workspace: `machine.exec('find', [dir, '-mindepth', '2', '-maxdepth', '2', '-name', '*.jsonl', '-mmin', '-' + minutes])`,
  minutes = `Math.ceil((now - since) / 60000)`; then `stat` each.
- Missing projects folder → no sessions (not an error).
- Reading: size ≤ 4 MB read whole; larger → last 2 MB (`tail -c 2097152 <file>` on a workspace, `readFile` + slice
  locally).

Machines run in parallel. `tools(hostId)` rejecting → `skipped`: `WorkspaceStoppedError` → reason
`'stopped, not checked'`, anything else → its message. Sessions sorted by `lastActiveAt` desc.

- [ ] **Step 1: Failing tests** with an in-memory fake `Machine` (map of path → text + mtime; `exec('find', …)` returns
  matching paths; `exec('tail', …)` returns the tail and records the call):
  - `'reads sessions on this computer and on running workspaces'` → two sessions, workspace one has `hostLabel`.
  - `'skips a stopped workspace without failing the rest'` → `skipped: [{ label, reason: 'stopped, not checked' }]`.
  - `'ignores transcripts older than the window and subagent folders'`.
  - `'reads only the end of a large workspace transcript'` → `tail` called, `readFile` not.
  - `'keeps the session list when gh fails'` → `githubNote` set, sessions present.
  - `'stores and clears the style'`.
  - `'writes from the cached activity'` → writer called once with that activity, no second gather.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Gather standup activity from every machine"`.

---

### Task 5: StandupWriter (one Claude call)

**Files:**
- Create: `src/main/standup/StandupWriter.ts`
- Test: `tests/main/standup/StandupWriter.test.ts`

**Interfaces:**
- Consumes: `QueryFn` from `src/main/agent/AgentSession.ts`; `fakeQuery` from `tests/fixtures`.
- Produces: `standupPrompt(input: StandupInput): string` and
  `class StandupWriter { constructor(queryFn: QueryFn, claudeExecutable?: string); write(input: StandupInput): Promise<StandupDraft> }`
  with `interface StandupInput { activity: StandupActivity; inProgress: string[]; style: string; now: Date }`.

Prompt: tells Claude to write the user's standup reply as plain Slack text (`*bold*`, `•` bullets) following the Style
text's shape and tone, using only the facts given, grouping sessions on the same ticket/PR, leaving out sessions that
did nothing worth reporting, and returning only the post. Facts: window label, each session
(`[folder · branch · machine] title`, prompts, last reply), PRs by event, In Progress cards (for Today).
Call options: `{ cwd: os.tmpdir(), model: 'haiku', tools: [], maxTurns: 1, persistSession: false, settingSources: [],
pathToClaudeCodeExecutable }`. Result = the `result` message with `subtype === 'success'` → `{ ok: true, text: result.trim() }`;
no result / error subtype / thrown → `{ ok: false, message }`. An activity with no sessions and no PRs returns
`{ ok: false, message: 'Nothing to report for this window.' }` without calling Claude.

- [ ] **Step 1: Failing tests:** `'puts sessions, PRs, cards and the style in the prompt'`;
  `'calls Claude with no tools and no saved session'` (asserts the options above on `calls[0].options`);
  `'returns the result text'` (fakeQuery messages `[{ type: 'result', subtype: 'success', result: ' text ' }]`);
  `'reports a failed call'`; `'does not call Claude with nothing to report'`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Write the standup draft with one Claude call"`.

---

### Task 6: IPC wiring

**Files:**
- Modify: `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/LoomServices.ts`
- Test: `tests/main/LoomServices.test.ts`

**Interfaces:**
- Produces in `LoomApi`:
  ```ts
  standup: {
    activity(): Promise<StandupActivity>
    write(inProgress: string[]): Promise<StandupDraft>
    style(): Promise<string>
    setStyle(text: string): Promise<void>
  }
  ```
  channels `'standup.activity' | 'standup.write' | 'standup.style' | 'standup.setStyle'`.
- `LoomServices` gets `readonly standup: StandupService`, built with `this.machines`, `this.hosts`, `this.github`,
  `new StandupWriter(queryFn, claudeExecutable)`, `this.settings`, `this.now`.

- [ ] **Step 1: Failing test** `'saves and reads the standup style'` through `handlers()['standup.setStyle']` /
  `['standup.style']`, and that an empty style reads back `DEFAULT_STANDUP_STYLE`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Expose the standup over IPC"`.

---

### Task 7: Renderer section

**Files:**
- Modify: `src/renderer/src/state/store.ts`, `src/renderer/src/components/RightPanel.tsx`,
  `src/renderer/src/styles/app.css`
- Create: `src/renderer/src/components/StandupPanel.tsx`
- Test: `tests/renderer/store.test.ts`

**Interfaces:**
- Store state: `standup: StandupActivity | null`, `standupBusy: boolean`, `standupError: string | null`,
  `standupDraft: string | null`, `standupWriting: boolean`.
- Store actions: `loadStandup(): Promise<void>` (no-op while busy), `writeStandup(): Promise<void>` (passes
  `"KEY: summary"` of `jiraCards` with `stage === 'in-progress'` when ready, else `[]`; on `{ ok: false }` sets
  `standupError`), `setStandupDraft(text: string): void`.
- Loading: `init` calls `loadStandup()` only when `rightPanelOpen`; `toggleRightPanel` calls it when opening and
  `standup` is null. No effects that set state (AGENTS.md).

`StandupPanel` (below `GitHubPanel`), same `panel` / `section-head` / `card-list` classes as `GitHubPanel`:
- head "Standup", ↻ (`loadStandup`), count = sessions.
- `panel-note muted`: `sinceLabel(...) · N sessions · M PRs`.
- one `card` per session: `card-key` = folder basename, `card-summary` = title ?? first prompt; a small badge with
  `hostLabel` when set. Then one muted line per PR event group (`merged #1, #2 · opened #3 · reviewed acme/app#4`).
- `⚠ <label> <reason>` per skipped machine; `githubNote` as a muted note.
- Buttons: **Write update** (disabled while writing; label "Writing…"), **Style…** toggles a `<textarea>` loaded from
  `api().standup.style()` on click and saved with `setStyle` on blur.
- Draft: `<textarea>` bound to `standupDraft` via `setStandupDraft`, then **Copy** (`navigator.clipboard.writeText`,
  label "Copied" for 2 s).

- [ ] **Step 1: Failing store tests** (fake `window.loom` as in the existing store tests):
  `'loads standup activity once while busy'`; `'writes with the in-progress cards'` (asserts
  `write` called with `['ABC-1: Fix it']`, draft set); `'shows the error when the draft fails'`.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/store.test.ts` — FAIL.
- [ ] **Step 3: Implement** store slice, `StandupPanel`, CSS (reuse existing classes; add only `.standup-draft`
  textarea sizing and the host badge).
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run typecheck` — all PASS.
- [ ] **Step 5: Check in the app**: `npm run dev`, open the right panel, see sessions; Write update produces a draft;
  Copy works. (Write update costs a small amount of real usage.)
- [ ] **Step 6: Update `AGENTS.md`** with one "Standup" bullet under "Things that aren't obvious" (sources, window,
  no-tools haiku call with `persistSession: false`, Style in settings). Commit
  `"Add the Standup section to the right panel"`.
