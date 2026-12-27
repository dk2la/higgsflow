import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { openCore } from '../../src/core'

declare module 'vitest' {
  interface ProvidedContext {
    /** A data folder as it is after the first start. Copy it: creating a database is slow. */
    template: string
  }
}

/** Creates one database for the whole test run. */
export default async function createTemplate(project: TestProject) {
  const folder = await mkdtemp(join(tmpdir(), 'higgsflow-template-'))
  await (await openCore(folder)).close()
  project.provide('template', folder)
  return () => rm(folder, { recursive: true, force: true })
}
