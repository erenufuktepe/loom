import type {
  AuthState,
  Job,
  JiraCard,
  JiraStatus,
  LoomEvent,
  NewJobInput,
  PermissionDecision,
  PermissionRequest,
  Project,
  SkillInfo,
  TranscriptEntry,
} from './models'

export interface LoomApi {
  auth: {
    check(): Promise<AuthState>
  }
  projects: {
    list(): Promise<Project[]>
    add(): Promise<Project | null>
    remove(projectId: string): Promise<void>
  }
  skills: {
    list(projectId: string): Promise<SkillInfo[]>
  }
  jobs: {
    list(): Promise<Job[]>
    create(input: NewJobInput): Promise<Job>
    send(jobId: string, text: string): Promise<void>
    stop(jobId: string): Promise<void>
    remove(jobId: string): Promise<void>
    transcript(jobId: string): Promise<TranscriptEntry[]>
  }
  permissions: {
    pending(): Promise<PermissionRequest[]>
    respond(requestId: string, decision: PermissionDecision): Promise<void>
  }
  jira: {
    status(): Promise<JiraStatus>
    connect(): Promise<JiraStatus>
    cancelConnect(): Promise<void>
    selectSite(siteId: string): Promise<JiraStatus>
    disconnect(): Promise<JiraStatus>
    cards(refresh: boolean): Promise<JiraCard[]>
  }
  onEvent(listener: (event: LoomEvent) => void): () => void
}

export const EVENT_CHANNEL = 'loom:event'

/** Every invokable method as "namespace.method", e.g. "jobs.create". */
export type InvokeChannel = {
  [N in Exclude<keyof LoomApi, 'onEvent'>]: `${N}.${Extract<keyof LoomApi[N], string>}`
}[Exclude<keyof LoomApi, 'onEvent'>]

export const INVOKE_CHANNELS: readonly InvokeChannel[] = [
  'auth.check',
  'projects.list',
  'projects.add',
  'projects.remove',
  'skills.list',
  'jobs.list',
  'jobs.create',
  'jobs.send',
  'jobs.stop',
  'jobs.remove',
  'jobs.transcript',
  'permissions.pending',
  'permissions.respond',
  'jira.status',
  'jira.connect',
  'jira.cancelConnect',
  'jira.selectSite',
  'jira.disconnect',
  'jira.cards',
]
