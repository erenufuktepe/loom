# Chat history: find old chats and see their project

## Why

Getting back into an old chat to keep working is hard. The sidebar's Recent shows only the 8 newest jobs that
don't need you and aren't working, so anything older can't be reached. A repo's sidebar entry opens only its
newest chat. In Recent, the project is a grey word inside the status line (`loom · Done 2h ago`), and general
chats read `General · <folder>`, so it's hard to tell which chat belongs to which project.

## Goals

- Every job (chat or job with a branch) reachable from one place, newest first.
- Find one by typing part of its title, repo, branch or Jira key.
- See a repo's whole history from the sidebar.
- Tell a row's project at a glance in Recent and in the new list.

## Non-goals

- Searching the conversation text (transcripts are read only when a job opens). Later, if title search isn't
  enough.
- Deleting, archiving or pinning from the list.
- Changing how a reopened chat resumes: opening a job and sending a message already continues its session.

## Approaches

1. **A Chats page (tab) with search** — picked. Fits the existing pattern (Board, Watch, Repos are tabs opened
   from the sidebar), has room for grouping, repo chips and full rows.
2. Search box and "Show all" inside the sidebar's Recent. Cheaper, but the sidebar is narrow and already holds
   Needs you / Working / Recent / Repos; a long history there pushes Repos out of sight.
3. A Cmd+K quick switcher (overlay). Fast when you remember the title, no help when you want to browse a repo's
   history. Covered instead by Cmd/Ctrl+K opening the Chats page with focus in the search box.

## Design

**Chats page** (`history` tab, opened from a sidebar nav button "Chats" below Repos, and by Ctrl/Cmd+K):

- Search box at the top, focused on open. Filters as you type, case-insensitive, every word must match one of:
  title, project name (general chats: their folder name), branch, Jira key.
- Repo chips under it: All, then each visible project that has jobs (most recently used first). One chip at a
  time; picking one narrows the list. Chips and search combine.
- List: all jobs of visible and general projects (never hidden ones or the standup's), newest `updatedAt` first,
  under headings Today / Yesterday / This week / Earlier.
- Row: project colour bar, project name, title, branch or Jira key when there is one, status dot, relative time
  of last activity. Click opens the job (`openJob`), same as the sidebar.
- Empty states: no jobs yet; nothing matches (with the search text).

**Sidebar repo click** opens the Chats page filtered to that repo (chip selected, search cleared) instead of its
newest chat. The `+` beside it still starts a new chat in that repo.

**Recent rows** (and the other sidebar job rows) get the project colour as a left bar, and the second line
leads with the project name in its own emphasis, then the status. General chats show their folder name, not
`General · <folder>`.

## Builder's calls

- Pure filtering/grouping goes in `state/history.ts` and is unit tested, like `state/home.ts`.
- The filter (search text, repo) lives in the store so the sidebar can set the repo; it isn't persisted.
- The display name for a project (folder name for general projects) is one shared helper used by the sidebar,
  the Chats page and the chips.
- Tab label, styling and keyboard handling follow Board/Repos.
