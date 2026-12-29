import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { INVOKE_CHANNELS, type InvokeChannel, type LoomApi } from '@shared/ipc'

type Invokable = Omit<LoomApi, 'onEvent'>
type Handler<C extends InvokeChannel> = C extends `${infer N extends keyof Invokable}.${infer M}`
  ? M extends keyof Invokable[N]
    ? Invokable[N][M]
    : never
  : never

export type Handlers = { [C in InvokeChannel]: Handler<C> }

/** What the page shows first: answered from Loom's own data, without running a program. */
const STORED: ReadonlySet<InvokeChannel> = new Set<InvokeChannel>([
  'projects.list',
  'hosts.list',
  'jobs.list',
  'jobs.transcript',
  'jobs.image',
  'permissions.pending',
  'settings.chatChoices',
  'standup.project',
  'general.project',
  'jira.status',
  'jira.cards',
])

/**
 * One ipcMain.handle per API method; the channel name is "namespace.method". Calls made before the handlers are ready
 * wait for them, so the page can load meanwhile; ones that may run a program also wait for `programs` (PATH is known).
 * Only frames `trusted` accepts get an answer.
 */
export function registerHandlers(
  ipcMain: Pick<IpcMain, 'handle'>,
  ready: Promise<Handlers>,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  programs: Promise<void> = Promise.resolve(),
): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Not allowed')
      const handler = (await ready)[channel] as (...args: unknown[]) => unknown
      if (!STORED.has(channel)) await programs
      return handler(...args)
    })
  }
}
