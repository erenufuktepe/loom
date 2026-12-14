# Linked project folders

## Why

Adding repos one by one is tedious when they all live under one folder (`C:\repos`). Link the parent folder once and every repo in it is a project, including repos cloned later.

## Goals

- Link a parent folder; each direct subfolder that is a git repo becomes a project.
- New repos show up without asking: rescan at startup and whenever the window gets focus.
- Removing one repo of a linked folder keeps it gone after rescans.

## Non-goals

- Nested repos (only direct children are scanned).
- Folders that aren't git repos.
- A file watcher. Focus rescans cover "clone in a terminal, switch back".

## Anti-goals

- Losing jobs. A rescan never deletes a project that has jobs.

## Approaches considered

1. **Rescan on startup + window focus + refresh button** (chosen). One `readdir` per linked folder, nothing long-running, same on Windows and macOS.
2. File watcher on the parent folder. Live even while focused, but watchers need lifecycle handling and differ by platform; the gain is seconds in a rare case.

## Design

**Storage** (new migration): table `project_roots (id, path UNIQUE, name, created_at)`. Projects get `root_id` (references `project_roots`, `ON DELETE SET NULL`) and `hidden` (0/1).

**Scan** (`ProjectStore`, main): for each root, list direct child folders, skipping dot folders. A folder is a repo when it has a `.git` entry (folder or file, so worktrees and submodules count); no git process is spawned.
- New repo path → new project with that `root_id`.
- A project already added by hand with the same path → adopted (gets the `root_id`; id and jobs unchanged).
- A root's project whose folder is gone → deleted if it has no jobs, otherwise kept.
- A root folder that is missing (unplugged drive) → skipped; its projects stay.
- Rescans within 2 s of the last one are skipped (focus fires often).

**Triggers**: app start, `BrowserWindow` `focus`, and a refresh button. Main sends a `projects` event (`projects`, `roots`) only when something changed; the renderer replaces its lists.

**Removing**:
- A project from a linked folder is *hidden* (`hidden = 1`, its jobs stay). Hidden projects aren't listed; the root's header offers "Show N hidden", which unhides them all.
- A project added by hand is deleted as today (with its jobs).
- Unlinking a root: its projects without jobs are deleted; those with jobs become standalone projects (and visible).

**IPC**: `projects.linkRoot()` (folder dialog, then scan), `projects.unlinkRoot(rootId)`, `projects.rescan()`, `projects.showHidden(rootId)`, and `projects.list()` returning `{ projects, roots }`. `Project` gains `rootId: string | null`; `ProjectRoot` is `{ id, name, path, hiddenCount }`.

**UI (Jobs view)**: the header gets a "Link a folder of repos" button beside "Add project". Each root is a section (name, refresh, unlink, "Show N hidden"); its projects sit under it, collapsed unless they have jobs, so 30 repos stay one line each. Hand-added projects stay in a "Projects" section as now. Removing a root's project says "Hide?" instead of "Remove?".

## Left to the builder

Exact icons and wording; how the scan is split between `ProjectStore` and a small scanner class; test layout (real temp folders with `.git` entries).
