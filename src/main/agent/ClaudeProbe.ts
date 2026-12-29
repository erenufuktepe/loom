import type { AccountInfo, ModelInfo, Options, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { AuthState, ModelOption, SkillInfo } from '@shared/models'
import { errorMessage, type QueryFn, type SessionConfig } from './AgentSession'
import { MessageQueue } from './MessageQueue'

/** Long enough for a slow start (session hooks, a workspace far away); one that hangs would load for ever. */
const PROBE_TIMEOUT_MS = 60_000

/** A Coder workspace to probe on: its host id (for the cache) and how to start Claude Code there. */
export interface ProbeHost {
  hostId: string
  spawn: NonNullable<SessionConfig['spawn']>
}

export interface ProbeResult {
  account: AccountInfo
  commands: SlashCommand[]
  models: ModelInfo[]
}

/**
 * Starts Claude Code in a folder without sending a prompt (so it costs nothing)
 * to read who is logged in and which skills, commands and models that folder sees.
 */
export class ClaudeProbe {
  private readonly cache = new Map<string, Promise<ProbeResult>>()

  constructor(
    private readonly queryFn: QueryFn,
    private readonly claudeExecutable?: string,
    private readonly timeoutMs = PROBE_TIMEOUT_MS,
  ) {}

  /** Results are cached per machine and folder; `on` runs it on another machine, else on this computer. */
  probe(cwd: string, { fresh = false, on }: { fresh?: boolean; on?: ProbeHost } = {}): Promise<ProbeResult> {
    const key = `${on?.hostId ?? 'local'}:${cwd}`
    const cached = this.cache.get(key)
    if (cached && !fresh) return cached
    const result = this.run(cwd, on)
    this.cache.set(key, result)
    result.catch(() => {
      if (this.cache.get(key) === result) this.cache.delete(key)
    })
    return result
  }

  async auth(cwd: string, env: NodeJS.ProcessEnv = process.env, on?: ProbeHost): Promise<AuthState> {
    try {
      const { account } = await this.probe(cwd, { fresh: true, on })
      return describeAccount(account, env)
    } catch (error) {
      return { status: 'error', message: errorMessage(error) }
    }
  }

  async skills(cwd: string, on?: ProbeHost): Promise<SkillInfo[]> {
    const { commands } = await this.probe(cwd, { on })
    return commands
      .filter((command) => !command.builtin)
      .map((command) => ({ name: command.name, description: command.description, argumentHint: command.argumentHint }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /** The models Claude Code offers there, in its order; `on` runs it on another machine, else on this computer. */
  async models(cwd: string, { on }: { on?: ProbeHost } = {}): Promise<ModelOption[]> {
    const { models } = await this.probe(cwd, { on })
    return models.map((model) => ({
      value: model.value,
      displayName: model.displayName,
      description: model.description,
      efforts: model.supportedEffortLevels ?? [],
    }))
  }

  private async run(cwd: string, on?: ProbeHost): Promise<ProbeResult> {
    const input = new MessageQueue<SDKUserMessage>()
    const start: Partial<Options> = on
      ? { spawnClaudeCodeProcess: on.spawn }
      : { pathToClaudeCodeExecutable: this.claudeExecutable }
    const query = this.queryFn({ prompt: input, options: { cwd, settingSources: ['user', 'project', 'local'], ...start } })
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      const late = () => reject(new Error(`Claude Code didn't answer in ${this.timeoutMs / 1000} s. Try again.`))
      timer = setTimeout(late, this.timeoutMs)
    })
    try {
      const answers = Promise.all([
        query.accountInfo(),
        query.supportedCommands(),
        // A Claude Code too old to list models must not break skills and the login check.
        query.supportedModels().catch(() => []),
      ])
      const [account, commands, models] = await Promise.race([answers, timeout])
      return { account, commands, models: models ?? [] }
    } finally {
      clearTimeout(timer)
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
