# "Start working" on a To Do Jira card

## Why

Starting on a Jira card took the New job form and a Start click, and the card stayed in To Do. The owner wants one button that moves the card to In Progress and opens a Claude conversation on its own branch.

## Design (approved)

- To Do cards in the Jira panel get a **Start working** button (shown on hover and focus, like other row actions). In Progress cards keep today's click-to-open-the-form behaviour.
- Clicking it:
  1. Picks the repo Loom remembers for that Jira project (`suggestedProjectId`, saved per Jira project key). If there is none, it falls back to today's pre-filled New job form; the job started there teaches Loom the repo for next time.
  2. Creates the job on a worktree branch named by `branchName` from `<KEY> <summary>` (the owner's `<key>-<summary>` rule), with the card's existing prompt (`cardPrompt`: read the card with the Jira tools, then plan with me), the job's title `<KEY> <summary>`, `jiraKey` set, and the current message-box choices (model, effort, mode).
  3. Opens the conversation tab.
  4. Moves the card to In Progress in Jira through the Atlassian MCP server: read the card's transitions and use the first one whose target status category is In Progress (status names vary by project). The card then shows in the In Progress list after the cards refresh.
- If the branch already exists, the job reuses it (today's worktree behaviour). If creating the job fails, nothing is moved in Jira and the error shows on the card. If the Jira move fails after the job started, the job stays and the card shows "Started, but couldn't move it to In Progress: <reason>".

## Approaches considered

1. **One button that creates the job, then moves the card** (chosen): the job never depends on Jira's answer, and a failed move is visible but harmless.
2. Move the card first, then start: a failed job would leave the card In Progress with nothing running.
3. Keep the form and add "Start and move": still a second click.

## Left to the builder

The MCP tool names for listing and applying transitions (discover them from the server's tool list; Atlassian's v2 server names them like `getTransitionsForJiraIssue` / `transitionJiraIssue`), the result parsing (search for shapes, as `JiraResultParser` does), and the button's look.
