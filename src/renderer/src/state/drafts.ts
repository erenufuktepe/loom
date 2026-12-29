import { create } from 'zustand'
import type { AttachmentInput } from '@shared/attachments'
import type { JiraCard, SkillInfo } from '@shared/models'
import type { DraftAttachment } from './attachments'
import { errorText } from './hosts'
import type { JobSource } from './newJob'

/** A message box's unsent message, with what its last send or added file said. */
export interface Draft {
  text: string
  files: DraftAttachment[]
  error: string | null
  /** Files being read, or the message on its way: sending waits, so messages keep their order. */
  busy: boolean
}

/** What the New job page holds until its job starts. */
export interface NewJobForm {
  projectId: string
  source: JobSource
  card: JiraCard | null
  skill: SkillInfo | null
  prompt: string
  isolate: boolean
  /** Null until edited: until then the name follows the card, skill or prompt. */
  branchEdit: string | null
  error: string | null
  submitting: boolean
}

export const EMPTY_DRAFT: Draft = { text: '', files: [], error: null, busy: false }

interface DraftsState {
  /** By tab key (`tabKey`): switching tabs unmounts a message box, so what's typed lives here. */
  drafts: Record<string, Draft>
  /** `key`: the project and card the form was opened for. */
  newJob: { key: string; form: NewJobForm } | null
  update(key: string, patch: (draft: Draft) => Partial<Draft>): void
  drop(key: string): void
  /** A draft chat became a job: what was typed meanwhile goes to the job's message box. */
  move(from: string, to: string): void
  putNewJob(key: string, form: NewJobForm): void
  /** False when that form is gone (its tab was closed). */
  patchNewJob(key: string, patch: Partial<NewJobForm>): boolean
  dropNewJob(): void
}

/** Its own store, so typing doesn't run the whole app's selectors. */
export const useDrafts = create<DraftsState>()((set, get) => ({
  drafts: {},
  newJob: null,

  update(key, patch) {
    set((state) => {
      const { [key]: current = EMPTY_DRAFT, ...others } = state.drafts
      const next = { ...current, ...patch(current) }
      const empty = !next.text && next.files.length === 0 && next.error === null && !next.busy
      return { drafts: empty ? others : { ...others, [key]: next } }
    })
  },

  drop(key) {
    set((state) => {
      const { [key]: _dropped, ...drafts } = state.drafts
      return { drafts }
    })
  },

  move(from, to) {
    const draft = get().drafts[from]
    get().drop(from)
    if (draft) get().update(to, () => ({ text: draft.text, files: draft.files }))
  },

  putNewJob(key, form) {
    set({ newJob: { key, form } })
  },

  patchNewJob(key, patch) {
    const current = get().newJob
    if (current?.key !== key) return false
    set({ newJob: { key, form: { ...current.form, ...patch } } })
    return true
  },

  dropNewJob() {
    set({ newJob: null })
  },
}))

/** Sends what a message box holds, emptying it at once; a failure puts it back and shows why. */
export async function sendDraft(
  key: string,
  send: (text: string, attachments: AttachmentInput[]) => Promise<void>,
): Promise<void> {
  const { drafts, update } = useDrafts.getState()
  const { text, files, busy } = drafts[key] ?? EMPTY_DRAFT
  const message = text.trim()
  if (busy || (!message && files.length === 0)) return
  update(key, () => ({ text: '', files: [], error: null, busy: true }))
  try {
    await send(
      message,
      files.map(({ name, data }) => ({ name, data })),
    )
  } catch (failure) {
    update(key, (draft) => ({ ...restored({ text: message, files }, draft), error: errorText(failure) }))
  } finally {
    update(key, () => ({ busy: false }))
  }
}

/** The message box of a job's Watch tile. Not the job tab's: that one may hold files and several lines. */
export const watchDraftKey = (jobId: string) => `watch:${jobId}`

/** A message that failed to send goes back in front of anything typed since. */
export function restored(sent: Pick<Draft, 'text' | 'files'>, current: Draft): Pick<Draft, 'text' | 'files'> {
  return {
    text: [sent.text, current.text].filter((text) => text.trim()).join('\n\n'),
    files: [...sent.files, ...current.files],
  }
}
