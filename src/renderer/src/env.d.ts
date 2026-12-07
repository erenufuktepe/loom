/// <reference types="vite/client" />
import type { LoomApi } from '@shared/ipc'

declare global {
  interface Window {
    loom: LoomApi
  }
}
