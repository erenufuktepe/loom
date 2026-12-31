# Repo files implementation plan

**Goal:** browse and edit any repo's files in a tab of its own, without a job.

**Spec:** `docs/superpowers/specs/2026-12-31-repo-files-design.md`

**Architecture:** main already answers `files.*` and `projects.changes` for a project, so this is renderer work only.
A `files` tab per project keeps its open file in `openFiles` under its own tab key, so saving, conflicts, late answers
and closing go through the code the Work pane uses.

## Constraints

No create, rename or delete. No new dependency. Colours only through variables, icons from `Icons.tsx`.
Not committed until the user asks.

## Tasks

1. **Tab** (`state/editors.ts`, `tests/renderer/editors.test.ts`): `{ kind: 'files'; projectId }`, key `files:<projectId>`,
   scope = the project, closes with its project, window title `Files`.
2. **Store** (`state/store.ts`, `tests/renderer/repoFiles.test.ts`): `showFiles(projectId)` opens the tab and reads the
   list, changes and branch; `openRepoFile(projectId, path)` shows a file, asking before dropping edits; a turn's end in
   the checkout re-reads an unedited file; a machine that connects loads the list; removing a repo with unsaved edits asks.
3. **View** (`components/FilesView.tsx`, `NoList.tsx`; `FilePane` takes the key it shows): header, list, editor, Start
   when the machine is stopped.
4. **Ways in** (`ReposView`, `AppSidebar`, `state/commands.ts`): button, hover icon, palette row.
5. **UI test** (`tests/ui/files.ui.ts`), full checks, AGENTS.md.

## Review focus

- A read that ends after another file was picked must not replace it.
- Unsaved edits survive a turn's end, a second click on the same file, and a refused close.
- A folder without git still lists its files.
- A failed read can be tried again by clicking the file.
- A stopped machine is never started by opening the tab.
