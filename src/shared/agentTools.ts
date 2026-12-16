import type { TranscriptItem } from './models'

/** The tool that starts a subagent: `Agent`, called `Task` by older Claude Code versions. */
export const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task'])

type ToolUse = Extract<TranscriptItem, { kind: 'tool-use' }>

export function isAgentCall(item: TranscriptItem): item is ToolUse {
  return item.kind === 'tool-use' && AGENT_TOOLS.has(item.name)
}

/** A call made with `run_in_background`: its tool result comes back at once, while the subagent keeps going. */
export function startsInBackground(input: unknown): boolean {
  return typeof input === 'object' && input !== null && (input as { run_in_background?: unknown }).run_in_background === true
}
