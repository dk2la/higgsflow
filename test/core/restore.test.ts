import { cp, mkdir, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { openCore, restoreBackup } from '../../src/core'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { board } from '../../src/core/migrations/2-board'
import { creditsUsed, unfinished, unfinishedActions, unsettled } from '../../src/shared/runs'
import { backupsIn, create, damage, damaged, filesIn, HOUR, problemOf, projects, threeBackups } from './backupHelper'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, NOON, openTestCore, pictureFile, testGenerator } from './helper'
import { filmWithAnna } from './portrait'
import { slowUpload } from './uploads'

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
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database', 'files'])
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
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database', 'files'])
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
  expect((await readdir(folder)).sort()).toEqual(['backups', 'database', 'files'])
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

it('asks about Jobs that still waited in the backup, because they may have been sent and paid for since', async () => {
  const folder = await newDataFolder()
  let at = NOON
  const film = await filmWithAnna({ folder, now: () => at })
  const portrait = await film.project.picture(film.anna, 'portrait.png')
  await expect.poll(() => backupsIn(folder)).toHaveLength(1)
  const uploads = slowUpload(film.fake)
  const max = await film.project.add('image', 'Max', 'beard', 'gpt_image_2_5')
  await film.project.act('put_in_port', { nodeId: max, resultId: portrait, port: 'image_references' })
  // More than an hour later the first change is both: a Node that generates, and what is made of a Result. Both wait for the upload.
  at += 2 * HOUR
  const both = await film.core.runTogether({ kind: 'user' }, [
    { action: 'generate', input: { id: max, credits: ENOUGH } }, { action: 'remove_background', input: { id: portrait, credits: 1 } },
  ])
  expect(both).toMatchObject({ ok: true })
  await expect.poll(async () => (await backupsIn(folder)).filter((name) => name !== 'unfinished')).toHaveLength(2)
  await expect.poll(() => uploads.length).toBeGreaterThan(0)
  for (const end of uploads) end('upload-1')
  await film.fake.finish('Max')
  await film.fake.finish('portrait')
  await expect.poll(async () => (await film.results()).length).toBe(3)
  await film.core.close()

  await damage(join(folder, 'database'))
  await restoreBackup(folder, (await problemOf(folder)).backup!)
  const next = testGenerator()
  const core = await openTestCore(folder, { generator: next.generator, now: () => at })
  const { runs, jobs, results } = (await core.snapshot()).rows
  expect(jobs).toMatchObject(Array(2).fill({ state: 'unclear', sentAt: at, higgsfieldId: null }))
  expect(creditsUsed(runs, jobs)).toBe(3)
  expect(unsettled(runs, jobs).map(({ says }) => says)).toEqual(['', 'Removing the background of "portrait": '].map((begins) => `${begins
    }It is not known whether Higgsfield made the result: It still waited to be sent when the backup was made that you went back to. HiggsFlow does not send it again, because it may have cost credits.`))
  // Nothing says that it was not sent, or to generate again.
  expect(unfinished(runs, jobs, results, max)).toBeNull()
  expect(unfinishedActions(runs, jobs, results)).toEqual([])
  expect(next.sent).toEqual([])
})

it('shows the files of the Results in the backup, and never puts a new one in place of a later one', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna')
  const before = await film.picture(anna, 'before.png')
  await first.close()
  // Its start makes the backup, and what comes after is lost with the damage.
  const second = await openTestCore(folder, { now: () => NOON + HOUR / 2 })
  const after = await accepted<{ id: string }>(second, 'add_file', { nodeId: anna, path: await pictureFile('after.png') })
  await second.close()
  const films = join(folder, 'files', 'Film')
  const there = await readdir(films)
  expect(there).toHaveLength(2)

  await damage(join(folder, 'database'))
  await restoreBackup(folder, (await problemOf(folder)).backup!)
  const core = await openTestCore(folder)
  expect((await readFile((await core.fileOf(before))!)).toString()).toContain('before.png')
  expect(await core.missingFiles(film.id)).toEqual([])
  expect(await core.fileOf(after.id)).toBeNull()
  expect(await readdir(films)).toEqual(there)
  const { id } = await accepted<{ id: string }>(core, 'add_file', { nodeId: anna, path: await pictureFile('new.png') })
  expect((await readFile((await core.fileOf(id))!)).toString()).toContain('new.png')
  expect(await readdir(films)).toHaveLength(3)
})

it('moves pictures out of the database again after restoring a backup from before they were files', async () => {
  const folder = await emptyFolder()
  const database = join(folder, 'database')
  const old = await PGlite.create(database)
  await old.exec(modelGroups)
  await old.exec(board)
  await old.exec(`
    UPDATE app_state SET schema_version = 2;
    INSERT INTO projects VALUES ('film', 'Film', 1);
    INSERT INTO nodes VALUES ('anna', 'film', 'image', 'Anna', '', null, '{}', 1, 0, 0, 2);
    INSERT INTO pictures VALUES ('p1', 'data:image/png,Anna');
    INSERT INTO results (id, project_id, node_id, kind, status, origin, name, picture_id, seed, prompt, credits, created_at, position)
      VALUES ('one', 'film', 'anna', 'image', 'kept', 'file', 'my.png', 'p1', 0, '', 0, 0, 3);
  `)
  await old.close()
  // Makes the backup, upgrades and moves the picture.
  await (await openTestCore(folder)).close()
  await damage(database)
  await restoreBackup(folder, (await problemOf(folder)).backup!)
  const core = await openTestCore(folder)
  expect(await readFile((await core.fileOf('one'))!, 'utf8')).toBe('Anna')
})
