import type { IpcMain } from 'electron'
import type { InvokeChannel, LoomApi } from '@shared/ipc'

type Invokable = Omit<LoomApi, 'onEvent'>
type Handler<C extends InvokeChannel> = C extends `${infer N extends keyof Invokable}.${infer M}`
  ? M extends keyof Invokable[N]
    ? Invokable[N][M]
    : never
  : never

export type Handlers = { [C in InvokeChannel]: Handler<C> }

/** One ipcMain.handle per API method; the channel name is "namespace.method". */
export function registerHandlers(ipcMain: IpcMain, handlers: Handlers): void {
  for (const [channel, handler] of Object.entries(handlers) as [string, (...args: unknown[]) => unknown][]) {
    ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args))
  }
}
