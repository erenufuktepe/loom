import { tmpdir } from 'node:os'
import type { StandupActivity, StandupDraft, StandupSession } from '@shared/models'
import { sinceLabel } from '@shared/standup'
import { errorMessage, type QueryFn } from '../agent/AgentSession'

export interface StandupInput {
  activity: StandupActivity
  /** The user's In Progress Jira cards, as "KEY: summary". */
  inProgress: string[]
  /** The user's example post or format notes. */
  style: string
  now: Date
}

/** Writes the standup draft with one Claude call: no tools, no settings, and no session left behind. */
export class StandupWriter {
  constructor(
    private readonly queryFn: QueryFn,
    private readonly claudeExecutable?: string,
  ) {}

  async write(input: StandupInput): Promise<StandupDraft> {
    if (input.activity.sessions.length === 0 && input.activity.pullRequests.length === 0) {
      return { ok: false, message: 'Nothing to report for this window.' }
    }
    try {
      const query = this.queryFn({
        prompt: standupPrompt(input),
        options: {
          cwd: tmpdir(),
          model: 'haiku',
          tools: [],
          maxTurns: 1,
          persistSession: false,
          settingSources: [],
          pathToClaudeCodeExecutable: this.claudeExecutable,
        },
      })
      for await (const message of query) {
        if (message.type !== 'result') continue
        if (message.subtype === 'success') return { ok: true, text: message.result.trim() }
        return { ok: false, message: `Claude couldn't write the update (${message.subtype}).` }
      }
      return { ok: false, message: 'Claude ended without an answer.' }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  }
}

/** The whole request: what to write, the user's style, then the facts. */
export function standupPrompt({ activity, inProgress, style, now }: StandupInput): string {
  const window = sinceLabel(new Date(activity.since), now)
  const pulls = activity.pullRequests.map((pr) => `- ${pr.event}: ${pr.repo}#${pr.number} ${pr.title}`)
  return [
    "Write my reply to my team's daily standup thread, from the facts below.",
    'Rules:',
    '- Follow the shape, headings and tone of the STYLE section. Plain Slack text: *bold* headings, • bullets.',
    '- Use only the facts given. Mention ticket keys and PR numbers when the facts show them.',
    '- One bullet per piece of work: group sessions and PRs about the same ticket or branch.',
    '- Leave out sessions that did nothing worth reporting (questions, setup, abandoned tries).',
    '- "Today" comes from the in-progress cards, open PRs and work the sessions left unfinished.',
    '- Reply with the post only, no preamble.',
    '',
    'STYLE:',
    style.trim(),
    '',
    `WINDOW: ${window} (until now)`,
    '',
    'CLAUDE CODE SESSIONS:',
    ...activity.sessions.map(describeSession),
    '',
    'PULL REQUESTS:',
    ...(pulls.length ? pulls : ['- none found']),
    '',
    'IN-PROGRESS CARDS:',
    ...(inProgress.length ? inProgress.map((card) => `- ${card}`) : ['- none']),
  ].join('\n')
}

function describeSession(session: StandupSession): string {
  const where = [session.folder, session.branch, session.hostLabel ?? 'this computer'].filter(Boolean).join(' · ')
  return [
    `## ${session.title ?? '(untitled)'} [${where}]`,
    ...session.prompts.map((prompt) => `> ${prompt.replace(/\s+/g, ' ')}`),
    ...(session.lastReply ? [`Last reply: ${session.lastReply.replace(/\s+/g, ' ')}`] : []),
  ].join('\n')
}
