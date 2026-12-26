import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from 'vitest'
import { CannotOpen, openCore, type Core, type CoreOptions } from '../../src/core'
import { accepted, newDataFolder, NOON, openTestCore } from './helper'

export const HOUR = 60 * 60_000

export const backupsIn = async (folder: string) => (await readdir(join(folder, 'backups')).catch(() => [])).sort()
/** The names of the Projects made in the test. */
export const projects = async (core: Core) =>
  (await core.snapshot()).rows.projects.filter(({ id }) => id !== 'example').map(({ name }) => name)
export const create = (core: Core, name: string) => accepted(core, 'create_project', { name })

/** Starts the app at a time, creates the Projects, and quits. */
export async function use(folder: string, at: number, ...names: string[]) {
  const core = await openTestCore(folder, { now: () => at })
  for (const name of names) await create(core, name)
  await core.close()
}

/** Fails to open the folder as it must, and gives what the user is told and offered. */
export async function problemOf(folder: string, options?: CoreOptions): Promise<CannotOpen> {
  const error: unknown = await openCore(folder, options).then((core) => core.close(), (reason: unknown) => reason)
  if (!(error instanceof CannotOpen)) throw new Error('It did not fail to open as expected', { cause: error })
  return error
}

export const damage = (database: string) => rm(join(database, 'global'), { recursive: true })
/** What a database folder holds, without the lock file PGlite writes at each try. */
export const filesIn = async (database: string) => (await readdir(database)).filter((name) => name !== 'postmaster.pid')
export const damaged = async (folder: string) => (await readdir(folder)).filter((name) => name.startsWith('database.damaged'))

/** Noon with nothing, 1 o'clock with Film, 2 o'clock with Film and Clip; Song is in no backup. */
export async function threeBackups() {
  const folder = await newDataFolder()
  await use(folder, NOON, 'Film')
  await use(folder, NOON + HOUR, 'Clip')
  await use(folder, NOON + 2 * HOUR, 'Song')
  expect(await backupsIn(folder)).toHaveLength(3)
  return folder
}
