import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// LOOM_SMOKE=1 runs the smoke tests instead: they drive the real Claude Code login and use real tokens.
const smoke = Boolean(process.env.LOOM_SMOKE)
// LOOM_UI=1 runs the UI tests: the built app in a real window, on made-up data.
const ui = Boolean(process.env.LOOM_UI)

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    include: smoke ? ['tests/smoke/**/*.smoke.ts'] : ui ? ['tests/ui/**/*.ui.ts'] : ['tests/**/*.test.ts'],
    globalSetup: ui ? ['tests/ui/globalSetup.ts'] : [],
    environment: 'node',
    execArgv: ['--disable-warning=ExperimentalWarning'],
    testTimeout: smoke ? 180_000 : ui ? 40_000 : 5_000,
    hookTimeout: ui ? 40_000 : 10_000,
    // How long expect.poll waits; a busy machine takes more than its usual second.
    expect: { poll: { timeout: ui ? 8_000 : 1_000 } },
  },
})
