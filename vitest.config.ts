import { defineConfig } from 'vitest/config'

export default defineConfig({ test: {
  globalSetup: 'test/core/template.ts',
  // Tests start only stand-ins. Should one ever reach Higgsfield's real CLI, that is signed out and can spend nothing.
  env: { HIGGSFIELD_CREDENTIALS_PATH: '/nowhere/credentials.json' },
  // A busy computer needs more than the one second it waits otherwise.
  expect: { poll: { timeout: 10_000 } },
} })
