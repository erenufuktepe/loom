# Chat controls: model, effort and mode per conversation

## Why

The owner wants the message box to work like the Claude app's: pick the model, how hard Claude thinks, and the mode (how careful it is) per conversation, without leaving it. Today every job uses the Claude Code default model, and one app-wide Approvals setting in the status bar applies to all jobs.

## Design (approved)

- **The box**: a rounded box like Claude's. Under the text: **Model** (the models the project's machine's Claude login offers, by display name), **Effort** (low … max, only the levels the chosen model supports; hidden when it supports none), **Mode** (Auto / Accept edits / Ask me / Plan), then Send.
- **Per conversation**: each job stores its model, effort and mode. A change applies to the open session from the next message without restarting it (`setModel`, `applyFlagSettings({ effortLevel })`, `setPermissionMode`); a closed session opens with them. Null model/effort means Claude Code's own default.
- **New chats** start with the choices used last (saved in settings as `jobs.lastChoices`); the first value of `mode` comes from the existing `jobs.approvalMode` setting. The New job form uses the same last choices.
- **Status bar**: the Approvals dropdown is removed; Mode replaces it.
- **Plan** is Claude Code's `plan` permission mode: Claude proposes and doesn't edit; its exit-plan request reaches the existing approval card. `bypassPermissions` stays excluded.
- **Coder workspaces**: the model list comes from the workspace's own Claude (probed there, like skills).

## Approaches considered

1. **Per-job columns plus live session calls** (chosen): matches the Claude app; changes apply without a restart.
2. Restart the session on every change: simpler, but loses the warm process and is slower.
3. Keep one app-wide setting for everything: what exists today; not per conversation.

## Left to the builder

The exact look (reuse the VS Code palette, compact dropdowns); caching the model list per machine; what to show while the list loads (the stored value or "Default").

## Addendum: suggested next message (owner request)

- Sessions open with the SDK's `promptSuggestions: true`. After a turn, Claude Code may send one `prompt_suggestion` (a predicted next user message); it is skipped on the first turn, in Plan mode and near the usage limit.
- Loom keeps the latest suggestion per job in memory only (like activity; never stored) and clears it when a message is sent or a new turn starts.
- The empty message box shows the suggestion as grey placeholder text with a "Tab" hint; pressing Tab while the box is empty puts the suggestion in the box (cursor at the end) to edit or send with Enter. Typing anything hides it.
