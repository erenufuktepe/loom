# One-click chat from a repo

## Why

Starting work on a repo took several manual steps (select, open the New job form, choose a type, type a prompt, press Start). The owner wants a click on a repo to land straight in a conversation.

## Design (approved)

- Clicking a repo's name in the Jobs view selects it, unfolds it and opens a conversation tab: the repo's job with the most recent activity (`updatedAt`), or, when it has none, an empty chat tab for that repo with the cursor in the message box. The arrow beside the name only folds and unfolds.
- The empty chat is a tab kind of its own (`chat` with the project id), titled "New chat". No job exists until the first message: sending it creates a plain chat job (project folder, no worktree branch, no skill, `kind: 'chat'`, prompt = the message, title from the job manager's default) and the tab becomes that job's conversation. Closing an empty chat leaves nothing behind.
- The New job form (+) stays for branches, skills and Jira cards. Coder repos behave the same.

## Approaches considered

1. **A draft tab that creates the job on first send** (chosen): nothing empty is stored.
2. Create a real job on every click: fills the list with blank jobs.
3. Open the New job form pre-filled: still needs Start.

## Left to the builder

The empty chat's look (reuse the conversation layout); error display if creating the job fails (keep the typed text).
