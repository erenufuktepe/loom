import type { AccountInfo, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { AuthState, SkillInfo } from '@shared/models'
import { errorMessage, type QueryFn } from './AgentSession'
import { MessageQueue } from './MessageQueue'

export interface ProbeResult {
  account: AccountInfo
  commands: SlashCommand[]
}

/**
 * Starts Claude Code in a folder without sending a prompt (so it costs nothing)
 * to read who is logged in and which skills and commands that folder sees.
 */
export class ClaudeProbe {
  private readonly cache = new Map<string, Promise<ProbeResult>>()

  constructor(
    private readonly queryFn: QueryFn,
    private readonly claudeExecutable?: string,
  ) {}

  probe(cwd: string, { fresh = false } = {}): Promise<ProbeResult> {
    const cached = this.cache.get(cwd)
    if (cached && !fresh) return cached
    const result = this.run(cwd)
    this.cache.set(cwd, result)
    result.catch(() => this.cache.delete(cwd))
    return result
  }

  async auth(cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<AuthState> {
    try {
      const { account } = await this.probe(cwd, { fresh: true })
      return describeAccount(account, env)
    } catch (error) {
      return { status: 'error', message: errorMessage(error) }
    }
  }

  async skills(cwd: string): Promise<SkillInfo[]> {
    const { commands } = await this.probe(cwd)
    return commands
      .filter((command) => !command.builtin)
      .map((command) => ({ name: command.name, description: command.description, argumentHint: command.argumentHint }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  private async run(cwd: string): Promise<ProbeResult> {
    const input = new MessageQueue<SDKUserMessage>()
    const query = this.queryFn({
      prompt: input,
      options: { cwd, settingSources: ['user', 'project', 'local'], pathToClaudeCodeExecutable: this.claudeExecutable },
    })
    try {
      const [account, commands] = await Promise.all([query.accountInfo(), query.supportedCommands()])
      return { account, commands }
    } finally {
      input.close()
      query.close()
    }
  }
}

export function describeAccount(account: AccountInfo, env: NodeJS.ProcessEnv): AuthState {
  const apiKeyOverride = Boolean(env.ANTHROPIC_API_KEY)
  const provider = account.apiProvider ?? 'firstParty'
  if (provider !== 'firstParty') return { status: 'ok', label: providerLabel(provider), apiKeyOverride, subscription: false }
  if (account.email) {
    const plan = account.subscriptionType ? ` · ${account.subscriptionType}` : ''
    // An ANTHROPIC_API_KEY in the environment wins over the login, so usage is billed to it.
    const subscription = Boolean(account.subscriptionType) && !apiKeyOverride
    return { status: 'ok', label: `${account.email}${plan}`, apiKeyOverride, subscription }
  }
  if (account.apiKeySource && account.apiKeySource !== 'none') {
    return { status: 'ok', label: `API key (${account.apiKeySource})`, apiKeyOverride, subscription: false }
  }
  return { status: 'not-logged-in' }
}

function providerLabel(provider: NonNullable<AccountInfo['apiProvider']>): string {
  const labels: Record<string, string> = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' }
  return labels[provider] ?? provider
}
