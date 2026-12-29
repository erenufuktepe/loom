import { createRequire } from 'node:module'

/** Electron's package downloads its binary on first use: once here, or test files starting together would all do it. */
export default function setup(): void {
  createRequire(import.meta.url)('electron')
}
