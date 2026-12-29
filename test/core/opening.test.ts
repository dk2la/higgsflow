import { cp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { openCore } from '../../src/core'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { prototypeState, stored } from './prototypeData'
import { accepted, emptyFolder, newDataFolder, newProject, openTestCore } from './helper'

/** A data folder where opening cannot work: a file stands where the database should be. */
const brokenFolder = async () => {
  const folder = join(await newDataFolder(), 'data')
  await writeFile(folder, '')
  return folder
}

it('says so when the data cannot be opened', async () => {
  await expect(openCore(await brokenFolder())).rejects.toThrow(
    /^HiggsFlow could not open your data, and it has no backup that opens\. Nothing was deleted\./,
  )
})

it('says so when the data cannot be opened because the disk is full', async () => {
  await expect(openCore(await brokenFolder(), { freeSpace: async () => 0 })).rejects.toThrow(/because the disk is almost full\./)
})

it.each([
  ['empty', ''],
  ['cut short', '-4'],
  ['complete', '-42\n/pglite/data\n1798320652\n5432\n\n\n       20         1\n'],
])('opens although a crash left a lock file that is %s', async (_state, content) => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  await accepted(core, 'create_model_group', { name: 'Before the crash' })
  await core.close()
  await writeFile(join(folder, 'database', 'postmaster.pid'), content)
  const { rows } = await (await openTestCore(folder)).snapshot()
  expect(rows.modelGroups.map((group) => group.name)).toContain('Before the crash')
})

it('starts normally after a crash during the first creation', async () => {
  const folder = await emptyFolder()
  // What a crash leaves under the temporary name: a database that is there only in part.
  await cp(join(await newDataFolder(), 'database'), join(folder, 'database.new'), { recursive: true })
  await rm(join(folder, 'database.new', 'global'), { recursive: true })
  const { revision, rows } = await (await openTestCore(folder)).snapshot()
  expect(revision).toBe(0)
  expect(rows.modelGroups).toHaveLength(5)
  await expect.poll(async () => (await readdir(folder)).sort()).toEqual(['backups', 'database', 'files'])
})

it('upgrades a database made before there were Projects, with what is in it', async () => {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  await old.exec(modelGroups)
  await old.exec(`
    UPDATE app_state SET schema_version = 1, revision = 1;
    INSERT INTO model_groups VALUES ('mine', 'Clips', '["kling3_0"]', null, 0);
    INSERT INTO activity (at, actor, action, summary, changes) VALUES (now(), '{"kind": "user"}', 'create_model_group', 'create Clips', '[]');
  `)
  await old.close()

  const core = await openTestCore(folder)
  const { revision, rows } = await core.snapshot()
  expect(revision).toBe(1)
  expect(rows.modelGroups).toEqual([{ id: 'mine', name: 'Clips', modelIds: ['kling3_0'], aspectRatio: null, position: 0 }])
  expect(await core.activity()).toMatchObject([{ projectId: null, actions: ['create_model_group'], summary: 'create Clips' }])
  const state = prototypeState()
  state.projects[0]!.name = 'From the prototype'
  expect(await core.importPrototype(stored(state))).toBeNull()
  expect((await core.snapshot()).rows.projects.map((project) => project.name)).toEqual(['From the prototype'])
  const film = await newProject(core)
  await film.add('video', 'Scene')
  expect((await film.board()).nodes).toMatchObject([{ modelId: 'kling3_0' }])
})
