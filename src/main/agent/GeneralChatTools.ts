import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { branchName } from '@shared/branchName'
import type { Job, NewJobInput } from '@shared/models'
import type { SessionExtras } from './AgentSession'

/** A repo the general chat can start jobs in. */
export interface RepoEntry {
  id: string
  name: string
  path: string
  /** "this computer", or the workspace's name. */
  where: string
}

export interface GeneralChatDeps {
  repos(): RepoEntry[]
  /** Jobs in your repos, newest first. */
  jobs(): Job[]
  startJob(input: NewJobInput): Promise<Job>
  /** The job's latest reply, if it has one. */
  lastReply(jobId: string): string | null
  ask(jobId: string, toolName: string, input: Record<string, unknown>, title: string): Promise<boolean>
}

export interface StartJobArgs {
  repo: string
  prompt: string
  title?: string
  branch?: string
  jiraKey?: string
}

const SERVER = 'loom'
const START_JOB = 'start_job'
const JOB_LIMIT = 30

/**
 * Loom's tools for a general chat: it runs above your repos and can start jobs in them, each on its own branch, so
 * they work in parallel and show in Loom's sidebar where you can open and continue them.
 */
export class GeneralChatTools {
  constructor(private readonly deps: GeneralChatDeps) {}

  /** The session additions for general chat job `jobId`, running in `place`. */
  extras(jobId: string, place: string): SessionExtras {
    const server = createSdkMcpServer({
      name: SERVER,
      version: '1.0.0',
      tools: [
        tool('list_repos', 'Lists the repos Loom knows: id, name, folder and the machine they are on.', {}, () =>
          Promise.resolve(this.listRepos()),
        ),
        tool(
          START_JOB,
          'Starts a Loom job: a separate Claude Code session in one repo, on a new branch of its own, that works in the ' +
            'background. The user approves each start, sees the job in Loom and can continue it. Give a complete, ' +
            'self-contained prompt: the job does not see this conversation.',
          {
            repo: z.string().describe('Repo id or name, from list_repos'),
            prompt: z.string().describe('The first message of the job'),
            title: z.string().optional().describe('Short title for the job'),
            branch: z.string().optional().describe('Branch name; default from the title (lowercase kebab-case, no /)'),
            jiraKey: z.string().optional().describe('Jira card key, when the work is for one'),
          },
          (args) => this.startJob(jobId, args),
        ),
        tool('list_jobs', "Lists Loom's recent jobs with their repo, status and branch.", {}, () =>
          Promise.resolve(this.listJobs()),
        ),
        tool(
          'job_reply',
          "Reads a job's latest reply, to check what a started job found or did.",
          { jobId: z.string().describe('Job id, from start_job or list_jobs') },
          (args) => Promise.resolve(this.jobReply(args.jobId)),
        ),
      ],
    })
    return {
      mcpServers: { [SERVER]: server },
      allowedTools: ['list_repos', START_JOB, 'list_jobs', 'job_reply'].map((name) => `mcp__${SERVER}__${name}`),
      appendSystemPrompt: systemNote(place),
    }
  }

  listRepos(): CallToolResult {
    const repos = this.deps.repos()
    if (repos.length === 0) return text('Loom has no repos yet. The user adds them from the sidebar.')
    return text(repos.map((repo) => `${repo.id}\t${repo.name}\t${repo.path}\t${repo.where}`).join('\n'))
  }

  async startJob(jobId: string, args: StartJobArgs): Promise<CallToolResult> {
    const repo = this.findRepo(args.repo)
    if (typeof repo === 'string') return failure(repo)
    const prompt = args.prompt.trim()
    if (!prompt) return failure('The prompt is empty.')
    const title = args.title?.trim() || undefined
    const label = title ?? prompt.split('\n')[0]!
    const branch = args.branch?.trim() || branchName(args.jiraKey ? `${args.jiraKey} ${label}` : label)
    const allowed = await this.deps.ask(
      jobId,
      'Start job',
      { repo: repo.name, branch, prompt },
      `Start a job in ${repo.name} on ${branch}`,
    )
    if (!allowed) return failure('The user declined to start this job.')
    try {
      const job = await this.deps.startJob({
        projectId: repo.id,
        kind: 'chat',
        prompt,
        title,
        branch,
        jiraKey: args.jiraKey?.trim() || undefined,
        model: null,
        effort: null,
      })
      return text(`Started job ${job.id} "${job.title}" in ${repo.name} on branch ${branch}. It shows in Loom's sidebar.`)
    } catch (error) {
      return failure(`Couldn't start the job: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  listJobs(): CallToolResult {
    const names = new Map(this.deps.repos().map((repo) => [repo.id, repo.name]))
    const jobs = this.deps.jobs().filter((job) => names.has(job.projectId)).slice(0, JOB_LIMIT)
    if (jobs.length === 0) return text('No jobs yet.')
    return text(
      jobs
        .map((job) =>
          [job.id, job.title, names.get(job.projectId), jobState(job), job.worktree?.branch ?? 'no branch'].join('\t'),
        )
        .join('\n'),
    )
  }

  jobReply(jobId: string): CallToolResult {
    const job = this.deps.jobs().find((candidate) => candidate.id === jobId)
    if (!job) return failure(`No job ${jobId}.`)
    const reply = this.deps.lastReply(jobId)
    return text(`${job.title} (${jobState(job)})\n\n${reply ?? 'No reply yet.'}`)
  }

  /** The repo `query` names, by id, else by name (case ignored); an error message when none or several match. */
  private findRepo(query: string): RepoEntry | string {
    const repos = this.deps.repos()
    const byId = repos.find((repo) => repo.id === query)
    if (byId) return byId
    const named = repos.filter((repo) => repo.name.toLowerCase() === query.trim().toLowerCase())
    if (named.length === 1) return named[0]!
    if (named.length > 1) {
      return `Several repos are named ${query}: ${named.map((repo) => `${repo.id} (${repo.where})`).join(', ')}. Use an id.`
    }
    return `No repo named ${query}. Call list_repos for the names.`
  }
}

function jobState(job: Job): string {
  if (job.status === 'idle') return job.lastOutcome ?? 'idle'
  return job.status
}

function systemNote(place: string): string {
  return [
    `You are Loom's general chat, running in ${place}, the folder above the user's repos.`,
    'Use it for questions about any repo, bugs, and planning (Jira cards included).',
    "To have work done in a repo, start a Loom job with the loom server's start_job tool rather than editing repos " +
      'from here: each job runs in its own branch, several can run at once, and the user can open and continue each ' +
      'one in Loom. Call list_repos first for the repo names. Check on jobs with list_jobs and job_reply.',
  ].join('\n')
}

function text(value: string): CallToolResult {
  return { content: [{ type: 'text', text: value }] }
}

function failure(value: string): CallToolResult {
  return { content: [{ type: 'text', text: value }], isError: true }
}
