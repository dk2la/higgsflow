import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, onTestFinished, vi } from 'vitest'
import { openCore, type Core, type CoreOptions } from '../../src/core'
import type { Actor } from '../../src/shared/changes'

/** A real database takes seconds to create when the computer is busy. */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

export const USER: Actor = { kind: 'user' }
export const AGENT: Actor = { kind: 'agent', name: 'Claude Code' }
export const NOON = Date.UTC(2026, 11, 26, 12)

const tempFolder = () => mkdtemp(join(tmpdir(), 'higgsflow-core-'))
const remove = (folder: string) => rm(folder, { recursive: true, force: true })

/** Creating a database is slow and copying one is not, so each test file creates one. */
let template: Promise<string> | undefined
const createTemplate = async () => {
  const folder = await tempFolder()
  await (await openCore(folder)).close()
  return folder
}
afterAll(async () => { if (template) await remove(await template) })

/** A data folder as it is after the first start. It is removed when the test ends. */
export async function newDataFolder(): Promise<string> {
  const folder = await tempFolder()
  onTestFinished(() => remove(folder))
  await cp(await (template ??= createTemplate()), folder, { recursive: true })
  return folder
}

/** Opens a core on a real database. Give the folder of an earlier one to test what is there after a restart. */
export async function openTestCore(folder?: string, options: CoreOptions = {}): Promise<Core> {
  const core = await openCore(folder ?? (await newDataFolder()), { now: () => NOON, ...options })
  onTestFinished(() => core.close())
  return core
}

/** Runs an Action that must be accepted, and gives what it returned. */
export async function accepted<Result = unknown>(core: Core, action: string, input: unknown, actor = USER): Promise<Result> {
  const outcome = await core.run(actor, action, input)
  if (!outcome.ok) throw new Error(`"${action}" was refused: ${outcome.reason}`)
  return outcome.result as Result
}

/** Runs an Action that must be refused, and gives the sentence the user sees. */
export async function refused(core: Core, action: string, input: unknown): Promise<string> {
  const outcome = await core.run(USER, action, input)
  if (outcome.ok) throw new Error(`"${action}" was accepted`)
  return outcome.reason
}
