import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import type { JiraCard, JiraSite, JiraStatus } from '@shared/models'
import { errorMessage } from '../agent/AgentSession'
import type { SettingsStore } from '../settings/SettingsStore'
import { NotSignedInError, type ToolCaller } from './AtlassianMcpClient'
import { JiraResultParser } from './JiraResultParser'

const SITE_KEY = 'jira.site'
const FOLDERS_KEY = 'jira.folders'
const MY_CARDS_JQL = 'assignee = currentUser() AND statusCategory in ("To Do", "In Progress") ORDER BY updated DESC'
const FIELDS = ['summary', 'status', 'priority', 'issuetype', 'updated', 'project']

export interface JiraAuth {
  hasTokens(): boolean
  signOut(): void
}

type Phase =
  | { state: 'idle'; message?: string }
  | { state: 'connecting' }
  | { state: 'choose-site'; sites: JiraSite[] }

/**
 * The Jira panel's data: one Jira site, the signed-in user's to-do and in-progress cards,
 * and which Loom project each Jira project was last worked in.
 */
export class JiraService {
  private phase: Phase = { state: 'idle' }
  private cache: { at: number; siteId: string; cards: Omit<JiraCard, 'suggestedProjectId'>[] } | null = null
  private readonly parser = new JiraResultParser()

  constructor(
    private readonly mcp: ToolCaller,
    private readonly settings: SettingsStore,
    private readonly auth: JiraAuth,
    private readonly onStatus: (status: JiraStatus) => void,
    private readonly now: () => number = Date.now,
    private readonly cacheMs = 60_000,
  ) {}

  status(): JiraStatus {
    if (this.phase.state === 'connecting') return { state: 'connecting' }
    if (this.phase.state === 'choose-site') return { state: 'choose-site', sites: this.phase.sites }
    const site = this.settings.get<JiraSite>(SITE_KEY)
    if (site && this.auth.hasTokens()) return { state: 'connected', site }
    return { state: 'disconnected', message: this.phase.message }
  }

  async connect(): Promise<JiraStatus> {
    if (this.phase.state === 'connecting') return this.status()
    this.setPhase({ state: 'connecting' })
    try {
      await this.mcp.connect({ interactive: true })
      const sites = this.parser.sites(await this.mcp.callTool('getAccessibleAtlassianResources', {}))
      if (sites.length === 0) throw new Error('This Atlassian account has no Jira site')
      if (sites.length === 1) {
        this.useSite(sites[0]!)
        this.setPhase({ state: 'idle' })
      } else {
        this.setPhase({ state: 'choose-site', sites })
      }
    } catch (error) {
      this.setPhase({ state: 'idle', message: errorMessage(error) })
    }
    return this.status()
  }

  async cancelConnect(): Promise<void> {
    if (this.phase.state !== 'connecting') return
    await this.mcp.close()
  }

  selectSite(siteId: string): JiraStatus {
    if (this.phase.state !== 'choose-site') return this.status()
    const site = this.phase.sites.find((candidate) => candidate.id === siteId)
    if (!site) throw new Error('Unknown Jira site')
    this.useSite(site)
    this.setPhase({ state: 'idle' })
    return this.status()
  }

  async disconnect(): Promise<JiraStatus> {
    await this.mcp.close()
    this.auth.signOut()
    this.settings.delete(SITE_KEY)
    this.cache = null
    this.setPhase({ state: 'idle' })
    return this.status()
  }

  /** Closes the connection but keeps the sign-in, for app shutdown. */
  async disconnectQuietly(): Promise<void> {
    await this.mcp.close().catch(() => {})
  }

  async cards(refresh = false): Promise<JiraCard[]> {
    const status = this.status()
    if (status.state !== 'connected') return []
    const { site } = status
    const fresh = this.cache && this.cache.siteId === site.id && this.now() - this.cache.at < this.cacheMs
    if (refresh || !fresh) {
      try {
        const result = await this.mcp.callTool('searchJiraIssuesUsingJql', {
          cloudId: site.id,
          jql: MY_CARDS_JQL,
          fields: FIELDS,
          maxResults: 100,
        })
        this.cache = { at: this.now(), siteId: site.id, cards: this.parser.cards(result, site) }
      } catch (error) {
        if (error instanceof UnauthorizedError || error instanceof NotSignedInError) {
          await this.mcp.close()
          this.auth.signOut()
          this.setPhase({ state: 'idle', message: 'Your Jira sign-in expired. Connect again.' })
          return []
        }
        throw error
      }
    }
    const folders = this.folders()
    return this.cache!.cards.map((card) => ({ ...card, suggestedProjectId: folders[card.projectKey] ?? null }))
  }

  /** Called when a job starts from a card, so that Jira project defaults to this folder next time. */
  rememberFolder(jiraKey: string, projectId: string): void {
    const projectKey = jiraKey.split('-')[0]
    if (!projectKey) return
    this.settings.set(FOLDERS_KEY, { ...this.folders(), [projectKey]: projectId })
  }

  private folders(): Record<string, string> {
    return this.settings.get<Record<string, string>>(FOLDERS_KEY) ?? {}
  }

  private useSite(site: JiraSite): void {
    this.settings.set(SITE_KEY, site)
    this.cache = null
  }

  private setPhase(phase: Phase): void {
    this.phase = phase
    this.onStatus(this.status())
  }
}
