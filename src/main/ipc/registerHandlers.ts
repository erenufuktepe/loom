import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { INVOKE_CHANNELS, type InvokeChannel, type LoomApi } from '@shared/ipc'

type Invokable = Omit<LoomApi, 'onEvent'>
type Handler<C extends InvokeChannel> = C extends `${infer N extends keyof Invokable}.${infer M}`
  ? M extends keyof Invokable[N]
    ? Invokable[N][M]
    : never
  : never

export type Handlers = { [C in InvokeChannel]: Handler<C> }

/**
 * One ipcMain.handle per API method; the channel name is "namespace.method". Calls made before the handlers are ready
 * wait for them, so the page can load meanwhile. Only frames `trusted` accepts get an answer.
 */
export function registerHandlers(
  ipcMain: Pick<IpcMain, 'handle'>,
  ready: Promise<Handlers>,
  trusted: (event: IpcMainInvokeEvent) => boolean,
): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Not allowed')
      const handler = (await ready)[channel] as (...args: unknown[]) => unknown
      return handler(...args)
    })
  }
}
