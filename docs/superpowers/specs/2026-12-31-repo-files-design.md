# Browse and edit a repo's files

Approved 2026-12-31.

## Why

Files could only be read and edited inside a job's Work pane. For a quick look or a small fix in a repo you had to
start a job or leave Loom for another editor.

## Goals

- Open any repo's files without a job, on this computer, a server or a Coder workspace.
- Find a file (tree or filter), read it, edit it, save it by hand.
- Never lose edits: neither yours nor Claude's.

## Not included

Creating, renaming or deleting files, searching inside files, committing, several files side by side.

## Design

- **Ways in**: a Files button on a repo's row on Repos, a files icon on hover beside a sidebar repo, and
  "Browse files in <repo>" in the command palette. A click on the repo itself still opens its chats.
- **A `files` tab per repo**, showing one file at a time. The header has the repo, its branch, its machine and New chat.
  The tree marks files with uncommitted changes.
- **It works in the repo's own checkout**, on the branch it's on. A job's worktree stays in that job's Files list.
- **Saving**: Ctrl/Cmd+S or Save. A file changed on disk since it was read gives a warning, not an overwrite.
  Picking another file or closing the tab with unsaved edits asks first.
- **Refresh**: when a turn ends in that checkout the lists and an unedited open file are read again; unsaved edits stay.
- **Stopped machine**: the page offers Start; it never starts one by itself.

## Approaches

1. **A tab per repo that reuses the Work pane's list and editor (picked).** Main already answers `files.*` for a
   project, so this is a page and some store work.
2. A Files pane beside a repo's empty chat: hidden behind a chat, and gone once the chat becomes a job.
3. A tab per file, as in VS Code: fills the strip, and brings back the layout that was removed on purpose.

## Left to the builder

Names, styles within the existing tokens, and how the Work pane's parts are shared.
