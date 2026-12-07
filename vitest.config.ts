import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// LOOM_SMOKE=1 runs the smoke tests instead: they drive the real Claude Code login and use real tokens.
const smoke = Boolean(process.env.LOOM_SMOKE)

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    include: smoke ? ['tests/smoke/**/*.smoke.ts'] : ['tests/**/*.test.ts'],
    environment: 'node',
    execArgv: ['--disable-warning=ExperimentalWarning'],
    testTimeout: smoke ? 180_000 : 5_000,
  },
})
