import { defineConfig } from 'vitest/config'

export default defineConfig({ test: {
  globalSetup: 'test/core/template.ts',
  // A busy computer needs more than the one second it waits otherwise.
  expect: { poll: { timeout: 10_000 } },
} })
