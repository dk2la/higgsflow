import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { openCore } from '../../src/core'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { emptyFolder, newDataFolder, newProject, openTestCore } from './helper'

/** A data folder where opening cannot work: a file stands where the database should be. */
const brokenFolder = async () => {
  const folder = join(await newDataFolder(), 'data')
  await writeFile(folder, '')
  return folder
}

it('says so when the data cannot be opened', async () => {
  await expect(openCore(await brokenFolder())).rejects.toThrow(
    'HiggsFlow could not open your data. Nothing was deleted. Try starting HiggsFlow again.',
  )
})

it('says so when the data cannot be opened because the disk is full', async () => {
  await expect(openCore(await brokenFolder(), { freeSpace: async () => 0 })).rejects.toThrow(/because the disk is almost full\./)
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
  const film = await newProject(core)
  await film.add('video', 'Scene')
  expect((await film.board()).nodes).toMatchObject([{ modelId: 'kling3_0' }])
})
