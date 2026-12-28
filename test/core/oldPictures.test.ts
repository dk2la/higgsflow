import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { board } from '../../src/core/migrations/2-board'
import { emptyFolder, openTestCore } from './helper'

const PICTURE = 'data:image/webp;base64,/wABcGljdHVyZQ=='
const CONTENT = Buffer.from('/wABcGljdHVyZQ==', 'base64')

/** A data folder from when pictures were in the database: Anna has two Results, a copy of one is in a Port, and one was undone. */
async function oldDataFolder(): Promise<string> {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  await old.exec(modelGroups)
  await old.exec(board)
  const result = (id: string, picture: string | null, node = 'anna', kind = 'image') =>
    `('${id}', 'film', '${node}', '${kind}', 'kept', 'file', 'my.png', ${picture ? `'${picture}'` : 'null'}, 0, '', 0, 0, nextval('positions'))`
  const row = (pictureId: string | null) => JSON.stringify({ id: 'x', projectId: 'film', kind: 'image', name: 'Undone', pictureId })
  await old.exec(`
    UPDATE app_state SET schema_version = 2, revision = 2;
    INSERT INTO projects VALUES ('film', 'Film', 1);
    INSERT INTO nodes VALUES ('anna', 'film', 'image', 'Anna', '', null, '{}', 1, 0, 0, 2);
    INSERT INTO pictures VALUES ('p1', '${PICTURE}'), ('p2', 'data:image/svg+xml,%3Csvg%2F%3E'), ('p3', 'data:image/png,undone'), ('p4', 'data:image/png,unused');
    INSERT INTO results (id, project_id, node_id, kind, status, origin, name, picture_id, seed, prompt, credits, created_at, position)
      VALUES ${[result('one', 'p1'), result('two', 'p2'), result('copy', 'p1', ''), result('cube', null, 'anna', '3d')].join()};
    INSERT INTO activity (project_id, at, actor, actions, summary, changes) VALUES
      ('film', now(), '{"kind": "user"}', '["add_picture"]', 'add', '[{"table": "results", "id": "x", "before": null, "after": ${row('p3')}}]'),
      ('film', now(), '{"kind": "user"}', '["trash_result"]', 'trash', '[{"table": "results", "id": "x", "before": ${row('p1')}, "after": ${row(null)}}]');
  `)
  await old.close()
  return folder
}

it('moves the pictures in the database into files, also those only undo needs', async () => {
  const folder = await oldDataFolder()
  const core = await openTestCore(folder)
  const { rows, revision } = await core.snapshot()
  expect(revision).toBe(2)
  expect(rows.results.map(({ id, file }) => [id, file])).toEqual([['one', 'Anna.webp'], ['two', 'Anna.svg'], ['copy', 'Anna.webp'], ['cube', null]])
  expect(await readFile((await core.fileOf('one'))!)).toEqual(CONTENT)
  expect(await readFile((await core.fileOf('two'))!, 'utf8')).toBe('<svg/>')
  expect(await core.missingFiles('film')).toEqual([])
  const [trash, add] = await core.activity()
  expect(add!.changes[0]!.after).toMatchObject({ file: 'Undone.png' })
  expect(trash!.changes[0]).toMatchObject({ before: { file: 'Anna.webp' }, after: { file: null } })
  expect(await readFile(join(folder, 'files', 'Film', 'Undone.png'), 'utf8')).toBe('undone')
  expect(JSON.stringify(await core.activity())).not.toContain('pictureId')
})

it('loses no picture and makes none twice when a full disk or a folder that cannot be made stops the move', async () => {
  const folder = await oldDataFolder()
  const files = join(folder, 'files')
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Nothing can be written where the folder should be.
  await writeFile(files, '')
  const without = await openTestCore(folder)
  expect((await without.missingFiles('film')).map(({ resultId }) => resultId).toSorted()).toEqual(['copy', 'one', 'two'])
  await without.close()
  await rm(files)
  const full = await openTestCore(folder, { freeSpace: async () => 0 })
  expect(await full.missingFiles('film')).toHaveLength(3)
  await full.close()
  // The third is about the backup that a full disk prevents.
  expect(logged).toHaveBeenCalledTimes(3)
  logged.mockRestore()

  const core = await openTestCore(folder)
  expect(await core.missingFiles('film')).toEqual([])
  expect((await readdir(join(files, 'Film'))).toSorted()).toEqual(['Anna.svg', 'Anna.webp', 'Undone.png'])
})

it('goes on with what a crash left written and not yet saved', async () => {
  const folder = await oldDataFolder()
  const files = join(folder, 'files')
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  // The name of the folder is saved first. Then nothing more is possible.
  await mkdir(files, { mode: 0o500 })
  await openTestCore(folder).then((core) => core.close())
  logged.mockRestore()
  await chmod(files, 0o700)
  const film = join(files, 'Film')
  await mkdir(film)
  await writeFile(join(film, 'Anna.webp'), CONTENT)
  await writeFile(join(film, 'Anna.svg'), '') // its name was only reserved
  await writeFile(join(film, 'Undone.png'), 'mine') // the user's own
  await mkdir(join(files, '.unfinished'))
  await writeFile(join(files, '.unfinished', 'half'), 'x')

  const core = await openTestCore(folder)
  expect(await core.missingFiles('film')).toEqual([])
  expect((await readdir(film)).toSorted()).toEqual(['Anna.svg', 'Anna.webp', 'Undone 2.png', 'Undone.png'])
  expect(await readFile(join(film, 'Undone.png'), 'utf8')).toBe('mine')
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
})
