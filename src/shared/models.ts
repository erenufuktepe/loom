export type JobStatus = 'idle' | 'queued' | 'running' | 'needs-approval' | 'failed'
export type JobKind = 'chat' | 'skill'

export interface Project {
  id: string
  name: string
  path: string
  createdAt: number
}

export interface Job {
  id: string
  projectId: string
  title: string
  kind: JobKind
  skill: string | null
  sessionId: string | null
  status: JobStatus
  costUsd: number
  createdAt: number
  updatedAt: number
}

export type TranscriptItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool-use'; id: string; name: string; input: unknown }
  | { kind: 'tool-result'; toolUseId: string; text: string; isError: boolean }
  | { kind: 'result'; costUsd: number; durationMs: number; isError: boolean }
  | { kind: 'error'; message: string }

export interface TranscriptEntry {
  seq: number
  item: TranscriptItem
}

export interface PermissionRequest {
  id: string
  jobId: string
  toolName: string
  input: Record<string, unknown>
  title?: string
  description?: string
}

export type PermissionDecision = 'allow' | 'allow-session' | 'deny'

export type AuthState =
  | { status: 'ok'; label: string; apiKeyOverride: boolean }
  | { status: 'not-logged-in' }
  | { status: 'error'; message: string }

export interface SkillInfo {
  name: string
  description: string
  argumentHint: string
}

export interface NewJobInput {
  projectId: string
  kind: JobKind
  prompt: string
  skill?: string
  title?: string
}

export type LoomEvent =
  | { type: 'job'; job: Job }
  | { type: 'job-removed'; jobId: string }
  | { type: 'item'; jobId: string; entry: TranscriptEntry }
  | { type: 'delta'; jobId: string; text: string }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-resolved'; requestId: string }
