import { cp, mkdir, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { openCore, restoreBackup } from '../../src/core'
import { backupsIn, create, damage, damaged, filesIn, HOUR, problemOf, projects, threeBackups } from './backupHelper'
import { NOON, openTestCore } from './helper'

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

it('offers a backup when the write-ahead log was cut short', async () => {
  const folder = await threeBackups()
  const log = join(folder, 'database', 'pg_wal')
  for (const name of await readdir(log)) if (/^[0-9A-F]{24}$/.test(name)) await truncate(join(log, name), 0)
  expect((await problemOf(folder)).backup).toBe(NOON + 2 * HOUR)
})
