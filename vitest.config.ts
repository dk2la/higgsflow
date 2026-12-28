import { defineConfig } from 'vitest/config'

export default defineConfig({ test: {
  globalSetup: 'test/core/template.ts',
  // Tests start only stand-ins. Should one ever reach Higgsfield's real CLI, that is signed out and can spend nothing.
  env: { HIGGSFIELD_CREDENTIALS_PATH: '/nowhere/credentials.json' },
  // A step takes a second at most, but on a busy computer or one of GitHub's it can take many times that.
  testTimeout: 60_000,
  hookTimeout: 60_000,
  expect: { poll: { timeout: 10_000 } },
} })
