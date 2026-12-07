import { homedir } from 'node:os'
import type { Job, LoomEvent, NewJobInput, Project } from '@shared/models'
import { AgentSession, type QueryFn } from './agent/AgentSession'
import { ClaudeProbe } from './agent/ClaudeProbe'
import { PermissionBroker } from './agent/PermissionBroker'
import type { LoomDatabase } from './db/LoomDatabase'
import type { Handlers } from './ipc/registerHandlers'
import type { ToolCaller } from './jira/AtlassianMcpClient'
import { JiraService, type JiraAuth } from './jira/JiraService'
import { JobManager } from './jobs/JobManager'
import { JobStore } from './jobs/JobStore'
import { ProjectStore } from './projects/ProjectStore'
import { SettingsStore } from './settings/SettingsStore'

export interface ServiceHost {
  emit(event: LoomEvent): void
  pickFolder(): Promise<string | null>
  notify(title: string, body: string): void
}

export interface LoomServicesOptions {
  database: LoomDatabase
  queryFn: QueryFn
  host: ServiceHost
  atlassian: { mcp: ToolCaller; auth: JiraAuth }
  claudeExecutable?: string
}

/** Builds the main-process object graph and exposes it as IPC handlers. */
export class LoomServices {
  readonly projects: ProjectStore
  readonly jobs: JobStore
  readonly broker: PermissionBroker
  readonly manager: JobManager
  readonly probe: ClaudeProbe
  readonly settings: SettingsStore
  readonly jira: JiraService
  private readonly host: ServiceHost

  constructor({ database, queryFn, host, atlassian, claudeExecutable }: LoomServicesOptions) {
    this.host = host
    this.settings = new SettingsStore(database)
    this.jira = new JiraService(atlassian.mcp, this.settings, atlassian.auth, (status) =>
      host.emit({ type: 'jira', status }),
    )
    this.projects = new ProjectStore(database)
    this.jobs = new JobStore(database)
    this.jobs.resetInterrupted()
    this.probe = new ClaudeProbe(queryFn, claudeExecutable)
    this.broker = new PermissionBroker({
      requested: (request) => {
        host.emit({ type: 'permission', request })
        this.manager.permissionChanged(request.jobId)
        host.notify('Approval needed', `${request.toolName} is waiting for you`)
      },
      resolved: (request) => {
        host.emit({ type: 'permission-resolved', requestId: request.id })
        this.manager.permissionChanged(request.jobId)
      },
    })
    this.manager = new JobManager({
      jobs: this.jobs,
      projects: this.projects,
      broker: this.broker,
      claudeExecutable,
      emit: (event) => host.emit(event),
      createSession: (config, onEvent) => new AgentSession(config, onEvent, queryFn),
      onTurnEnd: (job) => host.notify(job.title, job.status === 'failed' ? 'Job failed' : 'Job finished'),
    })
  }

  handlers(): Handlers {
    return {
      'auth.check': () => this.probe.auth(homedir()),
      'projects.list': () => Promise.resolve(this.projects.list()),
      'projects.add': () => this.addProject(),
      'projects.remove': (projectId) => Promise.resolve(this.manager.removeProject(projectId)),
      'skills.list': (projectId) => this.probe.skills(this.requireProject(projectId).path),
      'jobs.list': () => Promise.resolve(this.jobs.list()),
      'jobs.create': (input) => Promise.resolve(this.createJob(input)),
      'jobs.send': (jobId, text) => Promise.resolve(this.manager.send(jobId, text)),
      'jobs.stop': (jobId) => this.manager.stop(jobId),
      'jobs.remove': (jobId) => Promise.resolve(this.manager.remove(jobId)),
      'jobs.transcript': (jobId) => Promise.resolve(this.jobs.transcript(jobId)),
      'permissions.pending': () => Promise.resolve(this.broker.pendingRequests()),
      'permissions.respond': (requestId, decision) => Promise.resolve(this.broker.respond(requestId, decision)),
      'jira.status': () => Promise.resolve(this.jira.status()),
      'jira.connect': () => this.jira.connect(),
      'jira.cancelConnect': () => this.jira.cancelConnect(),
      'jira.selectSite': (siteId) => Promise.resolve(this.jira.selectSite(siteId)),
      'jira.disconnect': () => this.jira.disconnect(),
      'jira.cards': (refresh) => this.jira.cards(refresh),
    }
  }

  shutdown(): void {
    this.manager.shutdown()
    void this.jira.disconnectQuietly()
  }

  private createJob(input: NewJobInput): Job {
    const job = this.manager.create(input)
    if (job.jiraKey) this.jira.rememberFolder(job.jiraKey, job.projectId)
    return job
  }

  private async addProject(): Promise<Project | null> {
    const path = await this.host.pickFolder()
    return path ? this.projects.add(path) : null
  }

  private requireProject(projectId: string): Project {
    const project = this.projects.get(projectId)
    if (!project) throw new Error('Project not found')
    return project
  }
}
