import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { modelGroups } from '../../src/core/migrations/1-model-groups'
import { board } from '../../src/core/migrations/2-board'
import { files } from '../../src/core/migrations/3-files'
import { prototype } from '../../src/core/migrations/4-prototype'
import { undo as undoable } from '../../src/core/migrations/5-undo'
import { deletions } from '../../src/core/migrations/6-deletions'
import { turns } from '../../src/core/migrations/7-turns'
import { emptyFolder, openTestCore, USER } from './helper'
import { next, redo, rowsOf, undo } from './undoing'

const node = (text: string) => ({
  id: 'anna', projectId: 'film', kind: 'image', name: 'Anna', text, modelId: 'z_image', settings: {}, variants: 1, x: 0, y: 0, position: 2,
})
const run = { id: 'run', projectId: 'film', nodeId: 'anna', state: 'running' }

/** A database of version 6, in which somebody worked. */
async function versionSix(): Promise<string> {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  for (const step of [modelGroups, board, files, prototype, undoable, deletions]) await old.exec(step)
  const text = (before: string, after: string) => ({ table: 'nodes', id: 'anna', before: node(before), after: node(after) })
  const ran = { table: 'runs', id: 'run', before: null, after: run }
  const entry = (project: string, actions: string[], changes: unknown[], isUndoable: boolean, state = 'done') =>
    `('${project}', now(), '{"kind": "user"}', '${JSON.stringify(actions)}', '${actions.join(' and ')}', '${JSON.stringify(changes)}', ${isUndoable}, '${state}', ${state === 'undone' ? 5 : 'null'})`
  await old.exec(`
    UPDATE app_state SET schema_version = 6, revision = 9;
    INSERT INTO projects VALUES ('film', 'Film', 1), ('other', 'Other', 2);
    INSERT INTO nodes VALUES ('anna', 'film', 'image', 'Anna', 'blue coat', 'z_image', '{}', 1, 0, 0, 2);
    INSERT INTO runs VALUES ('run', 'film', 'anna', 'done', 'image', 'Anna', 'blue coat', 'z_image', 'Z Image', '{}', 2, '["z_image",{}]', 1, 0, 3);
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state, undone_at) VALUES ${[
      entry('film', ['create_project'], [], false),
      entry('film', ['write_text'], [text('', 'red coat')], true),
      entry('film', ['move_nodes'], [text('red coat', 'green coat')], true, 'undone'),
      entry('film', ['write_text', 'generate'], [text('red coat', 'blue coat'), ran], false),
      entry('film', ['generate'], [ran], false),
      entry('film', ['receive_result'], [], false),
      entry('other', ['rename_project'], [{ table: 'projects', id: 'other', before: { id: 'other', name: 'Other', position: 2, folder: null }, after: { id: 'other', name: 'Another', position: 2, folder: null } }], true, 'undone'),
      entry('other', ['generate'], [ran], false),
    ].join()};
  `)
  await old.close()
  return folder
}

it('upgrades a database of the version before with what is in it, and can undo what was sent together with generating', async () => {
  const core = await openTestCore(await versionSix())
  const before = await rowsOf(core)
  expect(before.projects.map(({ name }) => name)).toEqual(['Film', 'Other'])
  expect(before).toMatchObject({ nodes: [{ text: 'blue coat' }], runs: [{ id: 'run', state: 'done' }] })
  expect((await core.activity()).every(({ turns }) => turns.length === 0)).toBe(true)
  // What was undone before the group would damage it.
  expect(await next(core, 'film')).toEqual(['write_text and generate', null])
  expect(await next(core, 'other')).toEqual([null, 'rename_project'])

  await undo(core, 'film')
  expect(await rowsOf(core)).toMatchObject({ nodes: [{ text: 'red coat' }], runs: before.runs })
  expect(await next(core, 'film')).toEqual(['write_text', 'write_text and generate'])
  await redo(core, 'film')
  expect(await rowsOf(core)).toEqual(before)
  expect((await core.activity()).find(({ actions }) => actions.length === 2)!.turns).toMatchObject([{ what: 'undone', actor: USER }, { what: 'redone' }])
  await redo(core, 'other')
  expect((await rowsOf(core)).projects[1]!.name).toBe('Another')
})

it('brings back a Result that was undone before Results could have several files', async () => {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  for (const step of [modelGroups, board, files, prototype, undoable, deletions, turns]) await old.exec(step)
  const result = {
    id: 'own', projectId: 'film', nodeId: '', runId: null, kind: 'image', status: 'kept', origin: 'file', name: 'me.png', file: 'me.png', seed: 0,
    prompt: '', modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, createdAt: 0, position: 2,
  }
  await old.exec(`
    UPDATE app_state SET schema_version = 7, revision = 3;
    INSERT INTO projects VALUES ('film', 'Film', 1);
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state, undone_at) VALUES ('film', now(), '{"kind": "user"}',
      '["add_picture"]', 'add me.png', '${JSON.stringify([{ table: 'results', id: 'own', before: null, after: result }])}', true, 'undone', 3);
  `)
  await old.close()
  const core = await openTestCore(folder)
  await redo(core, 'film')
  expect((await rowsOf(core)).results).toEqual([{ ...result, parts: [] }])
})
