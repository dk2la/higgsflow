import { cp, mkdir, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { CannotOpen, openCore, restoreBackup, type Core, type CoreOptions } from '../../src/core'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { accepted, emptyFolder, newDataFolder, NOON, openTestCore } from './helper'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const backupsIn = async (folder: string) => (await readdir(join(folder, 'backups')).catch(() => [])).sort()
const projects = async (core: Core) => (await core.snapshot()).rows.projects.map(({ name }) => name)
const create = (core: Core, name: string) => accepted(core, 'create_project', { name })

/** Starts the app at a time, creates the Projects, and quits. */
async function use(folder: string, at: number, ...names: string[]) {
  const core = await openTestCore(folder, { now: () => at })
  for (const name of names) await create(core, name)
  await core.close()
}

/** Fails to open the folder as it must, and gives what the user is told and offered. */
async function problemOf(folder: string, options?: CoreOptions): Promise<CannotOpen> {
  const error: unknown = await openCore(folder, options).then((core) => core.close(), (reason: unknown) => reason)
  if (!(error instanceof CannotOpen)) throw new Error('It did not fail to open as expected', { cause: error })
  return error
}

const damage = (database: string) => rm(join(database, 'global'), { recursive: true })
/** What a database folder holds, without the lock file PGlite writes at each try. */
const filesIn = async (database: string) => (await readdir(database)).filter((name) => name !== 'postmaster.pid')
const damaged = async (folder: string) => (await readdir(folder)).filter((name) => name.startsWith('database.damaged'))

/** Noon with nothing, 1 o'clock with Film, 2 o'clock with Film and Clip; Song is in no backup. */
async function threeBackups() {
  const folder = await newDataFolder()
  await use(folder, NOON, 'Film')
  await use(folder, NOON + HOUR, 'Clip')
  await use(folder, NOON + 2 * HOUR, 'Song')
  expect(await backupsIn(folder)).toHaveLength(3)
  return folder
}

it('makes a backup at start, and at most once an hour while something changes', async () => {
  const folder = await newDataFolder()
  let time = NOON
  const core = await openTestCore(folder, { now: () => time })
  await core.snapshot()
  expect(await backupsIn(folder)).toEqual(['2026-12-26T12-00-00.000Z'])
  time = NOON + 59 * MINUTE
  await create(core, 'Film')
  await core.snapshot()
  expect(await backupsIn(folder)).toHaveLength(1)
  time = NOON + 3 * HOUR
  await core.snapshot()
  expect(await backupsIn(folder), 'nothing changed').toHaveLength(1)
  await create(core, 'Clip')
  await expect.poll(() => backupsIn(folder), { timeout: 20_000 }).toEqual(['2026-12-26T12-00-00.000Z', '2026-12-26T15-00-00.000Z'])
  await create(core, 'Song')
  await core.close()
  expect(await backupsIn(folder)).toHaveLength(2)

  await damage(join(folder, 'database'))
  expect((await problemOf(folder)).backup).toBe(NOON + 3 * HOUR)
  await restoreBackup(folder, NOON + 3 * HOUR)
  expect(await projects(await openTestCore(folder)), 'the change that made the backup due is in it').toEqual(['Film', 'Clip'])
})

it('makes a whole backup while the user goes on working', async () => {
  const folder = await newDataFolder()
  let time = NOON
  const core = await openTestCore(folder, { now: () => time })
  await create(core, 'Before')
  time += HOUR
  const names = ['Before']
  // The first of these makes the backup due, and the others arrive while it is being made.
  while (!(await backupsIn(folder)).includes('2026-12-26T13-00-00.000Z')) {
    names.push(`Film ${names.length}`)
    // Long enough to reach new files and pages of the database.
    const { id } = await accepted<{ id: string }>(core, 'create_project', { name: names.at(-1) })
    await accepted(core, 'add_node', { projectId: id, kind: 'text', name: 'x'.repeat(5000), x: 0, y: 0 })
  }
  await core.close()
  await damage(join(folder, 'database'))
  await restoreBackup(folder, NOON + HOUR)
  const restored = await openTestCore(folder)
  const kept = await projects(restored)
  expect(kept.length).toBeGreaterThan(2)
  expect(kept).toEqual(names.slice(0, kept.length))
  expect((await restored.snapshot()).rows.nodes.length).toBeGreaterThanOrEqual(kept.length - 2)
})

it('keeps the last seven', async () => {
  const folder = await newDataFolder()
  let time = NOON
  const core = await openTestCore(folder, { now: () => time })
  for (let i = 1; i <= 8; i++) {
    time += HOUR
    await create(core, `Film ${i}`)
  }
  await core.close()
  expect(await backupsIn(folder)).toEqual([14, 15, 16, 17, 18, 19, 20].map((hour) => `2026-12-26T${hour}-00-00.000Z`))
})

it('goes on working when a backup cannot be made', async () => {
  const folder = await newDataFolder()
  // Enough for an Action, not for a copy of the database.
  const core = await openTestCore(folder, { freeSpace: async () => 70 * 1024 * 1024 })
  await create(core, 'Film')
  expect(await projects(core)).toEqual(['Film'])
  expect(await backupsIn(folder)).toEqual([])
})

it('offers the newest backup, restores it when asked, and keeps the damaged data', async () => {
  const folder = await threeBackups()
  const database = join(folder, 'database')
  await damage(database)
  const left = await filesIn(database)

  const problem = await problemOf(folder)
  expect(problem.message).toBe('HiggsFlow could not open your data.')
  expect(problem.backup).toBe(NOON + 2 * HOUR)
  // Until the user agrees, nothing is different, however often the app is started.
  await problemOf(folder)
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database'])
  expect(await filesIn(database)).toEqual(left)
  expect(await backupsIn(folder)).toHaveLength(3)

  await restoreBackup(folder, problem.backup!, { now: () => NOON + 5 * HOUR })
  expect(await damaged(folder)).toEqual(['database.damaged-2026-12-26T17-00-00.000Z'])
  expect(await filesIn(join(folder, 'database.damaged-2026-12-26T17-00-00.000Z'))).toEqual(left)
  const core = await openTestCore(folder)
  expect(await projects(core)).toEqual(['Film', 'Clip'])
  await create(core, 'After it')
})

it('passes over backups that do not open or were cut short', async () => {
  const folder = await threeBackups()
  const [, second, third] = await backupsIn(folder)
  const backups = join(folder, 'backups')
  await damage(join(backups, third!))
  // What a crash leaves of a backup being made.
  await cp(join(backups, second!), join(backups, 'unfinished'), { recursive: true })
  await writeFile(join(backups, '.DS_Store'), '')
  await damage(join(folder, 'database'))

  const { backup } = await problemOf(folder)
  expect(backup).toBe(NOON + HOUR)
  await restoreBackup(folder, backup!)
  const core = await openTestCore(folder)
  expect(await projects(core)).toEqual(['Film'])
  await core.close()
  expect(await backupsIn(folder)).not.toContain('unfinished')
})

it('says so when no backup opens, and leaves the damaged data alone', async () => {
  const folder = await threeBackups()
  const database = join(folder, 'database')
  for (const name of await backupsIn(folder)) await damage(join(folder, 'backups', name))
  await damage(database)
  const left = await filesIn(database)
  const problem = await problemOf(folder)
  expect(problem.message).toBe(
    `HiggsFlow could not open your data, and it has no backup that opens. Nothing was deleted. The data is in ${database}.`,
  )
  expect(problem.backup).toBeNull()
  await expect(restoreBackup(folder, NOON)).rejects.toThrow('This backup cannot be opened. Nothing was changed.')
  expect(await filesIn(database)).toEqual(left)
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database'])
})

it.each<[string, (database: string) => Promise<unknown>]>([
  ['is there only in part', (database) => rm(join(database, 'PG_VERSION'))],
  ['is an empty folder', async (database) => { await rm(database, { recursive: true }); await mkdir(database) }],
  ['is gone', (database) => rm(database, { recursive: true })],
  ['has unreadable Projects', async (database) => {
    const sql = await PGlite.create(database)
    const { path } = (await sql.query<{ path: string }>(`SELECT pg_relation_filepath('projects') AS path`)).rows[0]!
    await sql.close()
    await writeFile(join(database, path), Buffer.alloc(8192, 5))
  }],
])('never starts empty when the database %s', async (_state, harm) => {
  const folder = await threeBackups()
  await harm(join(folder, 'database'))
  const { backup } = await problemOf(folder)
  expect(backup).toBe(NOON + 2 * HOUR)
  await restoreBackup(folder, backup!)
  expect(await projects(await openTestCore(folder))).toEqual(['Film', 'Clip'])
})

it('finishes restoring after a crash in the middle of it', async () => {
  const folder = await threeBackups()
  const database = join(folder, 'database')
  // The crash came after the damaged data was put aside and before the backup took its place.
  await cp(join(folder, 'backups', (await backupsIn(folder))[1]!), join(folder, 'database.restored'), { recursive: true })
  await rm(database, { recursive: true })
  const core = await openTestCore(folder)
  expect(await projects(core)).toEqual(['Film'])
  await core.close()

  // The crash came before anything was put aside, so the user is asked again.
  await cp(database, join(folder, 'database.restored'), { recursive: true })
  await cp(database, join(folder, 'database.trial'), { recursive: true })
  await create(await openTestCore(folder), 'Still here')
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database'])
})

it('offers no backup while the disk is almost full, because the data may be fine', async () => {
  const folder = await threeBackups()
  await damage(join(folder, 'database'))
  await expect(openCore(folder, { freeSpace: async () => 0 })).rejects.toThrow(/because the disk is almost full\./)
  expect((await problemOf(folder)).backup).toBe(NOON + 2 * HOUR)
})

/** A data folder of the version before there were Projects, with one Model group. */
async function oldFolder(alsoDo = '') {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  await old.exec(modelGroups)
  await old.exec(`
    UPDATE app_state SET schema_version = 1;
    INSERT INTO model_groups VALUES ('mine', 'Clips', '[]', null, 0);
    ${alsoDo}
  `)
  await old.close()
  return folder
}

/** Reads the data as the version before there were Projects would. */
async function readAsOld(database: string) {
  const sql = await PGlite.create(database)
  const version = (await sql.query('SELECT schema_version FROM app_state')).rows
  const groups = (await sql.query('SELECT name FROM model_groups')).rows
  await sql.close()
  return { version, groups }
}
const OLD = { version: [{ schema_version: 1 }], groups: [{ name: 'Clips' }] }

it('makes a backup before it upgrades the data', async () => {
  const folder = await oldFolder()
  await use(folder, NOON)
  const backups = await backupsIn(folder)
  expect(backups).toHaveLength(1)
  await damage(join(folder, 'database'))
  await restoreBackup(folder, (await problemOf(folder)).backup!)
  const core = await openTestCore(folder)
  expect((await core.snapshot()).rows.modelGroups.map(({ name }) => name)).toEqual(['Clips'])
  // Restoring upgraded a copy.
  expect(await readAsOld(join(folder, 'backups', backups[0]!))).toEqual(OLD)
})

it('leaves the old data usable when upgrading it fails', async () => {
  // The upgrade creates a table of this name.
  const folder = await oldFolder('CREATE TABLE projects (id text);')
  for (let start = 0; start < 2; start++) {
    const problem = await problemOf(folder)
    expect(problem.message).toBe(
      'HiggsFlow could not bring your data up to date. Nothing was changed: the version you used before still opens it.',
    )
    expect(problem.backup).toBeNull()
  }
  expect(await readAsOld(join(folder, 'database'))).toEqual(OLD)
  // Failed starts do not push out older backups.
  expect(await backupsIn(folder)).toEqual([])
})

it('does not upgrade without room for a backup', async () => {
  const folder = await oldFolder()
  await expect(openCore(folder, { freeSpace: async () => 70 * 1024 * 1024 })).rejects.toThrow(/because the disk is almost full\./)
  expect(await readAsOld(join(folder, 'database'))).toEqual(OLD)
})

it('opens what a cut-short file of the write-ahead log leaves, or offers a backup', async () => {
  const folder = await threeBackups()
  const log = join(folder, 'database', 'pg_wal')
  for (const name of await readdir(log)) if (/^[0-9A-F]{24}$/.test(name)) await truncate(join(log, name), 0)
  expect((await problemOf(folder)).backup).toBe(NOON + 2 * HOUR)
})
