import type { Job, TranscriptEntry, TranscriptItem } from '@shared/models'
import { toolSummary } from '@shared/toolSummary'

/** A conversation as a Markdown document: what you and Claude said, and a line per tool call without its output. */
export function conversationMarkdown(job: Job, projectName: string, entries: TranscriptEntry[]): string {
  const about = [projectName, job.worktree?.branch, job.jiraKey, new Date(job.createdAt).toISOString().slice(0, 10)]
  const parts = [`# ${job.title}`, about.filter(Boolean).join(' · ')]
  let speaker: 'You' | 'Claude' | null = null
  let tools: string[] = []
  const endTools = () => {
    if (tools.length > 0) parts.push(tools.join('\n'))
    tools = []
  }
  for (const { item } of entries) {
    const text = itemText(item)
    if (text === null) continue
    const next = item.kind === 'user' ? 'You' : 'Claude'
    if (next !== speaker) {
      endTools()
      parts.push(`## ${next}`)
      speaker = next
    }
    if (item.kind === 'tool-use') {
      tools.push(text)
    } else {
      endTools()
      parts.push(text)
    }
  }
  endTools()
  return `${parts.join('\n\n')}\n`
}

function itemText(item: TranscriptItem): string | null {
  switch (item.kind) {
    case 'user': {
      const files = item.attachments?.map((file) => `- Attached: ${file.name}`).join('\n')
      return [item.text, files].filter(Boolean).join('\n\n') || null
    }
    case 'assistant':
      return item.text.trim() || null
    case 'tool-use': {
      const summary = toolSummary(item.input)
      return summary ? `- ${item.name}: ${inlineCode(summary)}` : `- ${item.name}`
    }
    case 'error':
      return `> **Error:** ${item.message.replaceAll('\n', '\n> ')}`
    default:
      return null
  }
}

/** With more backticks around it than it has in a row. */
function inlineCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  if (longest === 0) return `\`${text}\``
  const ticks = '`'.repeat(longest + 1)
  return `${ticks} ${text} ${ticks}`
}

/** The job's title without what a file name can't have. */
export function conversationFileName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return `${name.replace(/[. ]+$/, '') || 'Conversation'}.md`
}
