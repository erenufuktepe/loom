import { tabScope, type EditorTab } from './editors'

/** Colours that read on the dark theme and tell apart at a glance (VS Code Dark+ tones). */
export const PROJECT_COLOURS = [
  '#4fc1ff',
  '#4ec9b0',
  '#89d185',
  '#dcdcaa',
  '#ff9e64',
  '#f48771',
  '#c586c0',
  '#9d7cd8',
  '#d7ba7d',
] as const

/** A project's colour, from its id (FNV-1a), so it never changes and needs nothing stored. */
export function projectColour(projectId: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < projectId.length; i++) {
    hash ^= projectId.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return PROJECT_COLOURS[(hash >>> 0) % PROJECT_COLOURS.length]!
}

/** The project a tab belongs to: its job's, or the project itself; null for tabs of no project. */
export function tabProjectId(tab: EditorTab, jobs: Record<string, { projectId: string } | undefined>): string | null {
  const scope = tabScope(tab)
  if (!scope) return null
  return scope.kind === 'project' ? scope.id : (jobs[scope.id]?.projectId ?? null)
}
