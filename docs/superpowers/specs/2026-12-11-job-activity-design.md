# Job activity: show when a job is working

## Why

After sending a message to a job, the user can't tell whether Claude is working on it, finished, or stuck. Today the only signal is an 8px dot (meaning on hover), nothing changes on screen while Claude thinks, and a finished job looks the same as a stopped one. The goal is a job view that makes this obvious at a glance, in the spirit of Claude Code's terminal: a live line while it works, each step as it happens, a clear ending.

## Goals

- From the moment a message is sent until the turn ends, a live status line above the composer, with animation and an elapsed timer, naming what is happening: Thinking…, Writing…, Running `<tool summary>`…, Waiting for your approval, Queued.
- Tool calls read as a running list of steps; the one in progress says "running…" with its own timer. Finished steps stay expandable as today.
- The turn ends visibly: "✓ Done in 1m 12s", "Stopped" or "Failed", so finished never looks like idle.
- The sidebar shows a short word next to each job's dot (working, needs you, queued, done, stopped, failed), surviving a restart.

## Non-goals

- Token counts, cost or model details in the status line.
- Notifications beyond the existing ones.
- Changing the Changes tab, the composer or permission cards.

## Anti-goals

- A status that says "working" when nothing is running (a crashed or closed session must end the turn as today).
- A copy of Claude Code's look: same idea and layout, Loom's own styling.

## Approaches

1. **Renderer-only**: derive everything from the status, streamed text and tool items the window already gets. Can't tell thinking from a slow start, and the sidebar can't say "done" without loading every transcript.
2. **Main tracks activity per job** *(picked)*: `JobManager` already sees every SDK event, so it keeps a small current activity per job and saves how the last turn ended. The renderer only draws it and ticks timers. Costs one migration and one event type.

The user picked 2: it's the only one that can show "Thinking…" and the sidebar labels, which are what answers "is it working?".

## Design

- **Activity (live, not stored)**: `JobActivity = { phase: 'thinking' | 'writing' | 'tool'; tool?: { name; summary }; since: number }`. The normalizer emits `activity` events from the stream: a thinking block start → thinking, a text delta → writing, a complete `tool_use` → tool (with the same one-line summary the transcript uses), a tool result → thinking. `JobManager` sends `{ type: 'activity', jobId, activity }` to the renderer only when the phase or tool changes, and clears it (null) when the turn ends.
- **Turn record (stored on the job)**: two new `jobs` columns, `turn_started_at` and `last_outcome` (`done` | `stopped` | `failed` | null), through a migration. `startTurn` sets `turnStartedAt`; `finishTurn` sets `lastOutcome` (stopped when the user stopped it, failed when the turn errored or the session died, done otherwise). Both are on `Job`, so they arrive with the existing `job` events.
- **Status line**: rendered in `JobView` above the composer while the job is running, queued or needs approval. Text comes from status + activity: needs-approval → "Waiting for your approval", queued → "Queued", activity tool → "Running `summary`…", writing → "Writing…", thinking or no activity yet → "Thinking…". Timer counts from `turnStartedAt`. Includes the Stop button. After the turn: "✓ Done in …", "Stopped", "Failed" from `lastOutcome`.
- **Steps**: a tool row without a result shows "running…" and its own timer (from when the row appeared); with a result it looks settled.
- **Sidebar**: a short label after the title from status, then `lastOutcome` when idle.
- **Shared wording**: one function maps status + activity + outcome to the label, used by the status line, the sidebar and the dot's hover text, with unit tests.

## Left to the builder

- Exact symbols, animation and colors (respect `prefers-reduced-motion`, as the dot does).
- Whether a renderer reload asks main for current activities or shows "Thinking…" until the next change (either is fine).
- How jobs created before the migration read (null outcome → no label).
