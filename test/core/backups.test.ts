import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { openCore, restoreBackup } from '../../src/core'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { backupsIn, create, damage, HOUR, problemOf, projects, use } from './backupHelper'
import { accepted, emptyFolder, newDataFolder, NOON, openTestCore } from './helper'

const MINUTE = 60_000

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
  expect((await restored.snapshot()).rows.nodes.filter(({ name }) => name.startsWith('xxx')).length).toBeGreaterThanOrEqual(kept.length - 2)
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

it('keeps the backup from before the last upgrade beside the last seven, and it can be restored', async () => {
  const folder = await oldFolder()
  let time = NOON
  const before = await openTestCore(folder, { now: () => time })
  for (let hour = 1; hour <= 8; hour++) {
    time += HOUR
    await create(before, `Film ${hour}`)
  }
  await before.close()
  const kept = await backupsIn(folder)
  expect(kept).toHaveLength(8)
  expect(await readAsOld(join(folder, 'backups', kept[0]!))).toEqual(OLD)

  // Nothing newer opens, so it is the one that is offered.
  await damage(join(folder, 'database'))
  for (const name of kept.slice(1)) await damage(join(folder, 'backups', name))
  const { backup } = await problemOf(folder)
  expect(backup).toBe(NOON)
  await restoreBackup(folder, backup!)
  const core = await openTestCore(folder)
  expect((await core.snapshot()).rows.modelGroups.map(({ name }) => name)).toEqual(['Clips'])
  expect(await projects(core)).toEqual([])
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

it('keeps the backup of the old data when the upgraded data cannot be read', async () => {
  const folder = await oldFolder()
  const database = join(folder, 'database')
  const sql = await PGlite.create(database)
  const { path } = (await sql.query<{ path: string }>(`SELECT pg_relation_filepath('model_groups') AS path`)).rows[0]!
  await sql.close()
  await writeFile(join(database, path), Buffer.alloc(8192, 5))
  expect((await problemOf(folder)).message).toMatch(/no backup that opens/)
  expect(await backupsIn(folder)).toHaveLength(1)
})

it('does not upgrade without room for a backup', async () => {
  const folder = await oldFolder()
  await expect(openCore(folder, { freeSpace: async () => 70 * 1024 * 1024 })).rejects.toThrow(/because the disk is almost full\./)
  expect(await readAsOld(join(folder, 'database'))).toEqual(OLD)
})
