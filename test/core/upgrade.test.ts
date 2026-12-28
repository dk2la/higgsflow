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
import { jobs } from '../../src/core/migrations/8-jobs'
import { creditsUsed } from '../../src/shared/runs'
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

it('upgrades an older database with what is in it, and can undo what was sent together with generating', async () => {
  const core = await openTestCore(await versionSix())
  const before = await rowsOf(core)
  expect(before.projects.map(({ name }) => name)).toEqual(['Film', 'Other'])
  expect(before).toMatchObject({ nodes: [{ text: 'blue coat', voice: null }], runs: [{ id: 'run', state: 'done', action: 'generate' }] })
  expect((await core.activity()).every(({ turns }) => turns.length === 0)).toBe(true)
  // What undo works from has every field, in all entries.
  const changed = (await core.activity()).flatMap(({ changes }) => changes)
  expect(changed.filter(({ table }) => table === 'projects')).toMatchObject([{ before: { name: 'Other', budget: null }, after: { name: 'Another', budget: null } }])
  expect(changed.filter(({ table }) => table === 'runs')).toMatchObject(Array(3).fill({ before: null, after: { id: 'run', budgetId: null, resultId: null, action: 'generate' } }))
  // What was undone before the group would damage it.
  expect(await next(core, 'film')).toEqual(['write_text and generate', null])
  expect(await next(core, 'other')).toEqual([null, 'rename_project'])

  await undo(core, 'film')
  expect(await rowsOf(core)).toMatchObject({ nodes: [{ text: 'red coat', voice: null }], runs: before.runs })
  expect(await next(core, 'film')).toEqual(['write_text', 'write_text and generate'])
  await redo(core, 'film')
  expect(await rowsOf(core)).toEqual(before)
  expect((await core.activity()).find(({ actions }) => actions.length === 2)!.turns).toMatchObject([{ what: 'undone', actor: USER }, { what: 'redone' }])
  await redo(core, 'other')
  expect((await rowsOf(core)).projects[1]!.name).toBe('Another')
})

/** A Result as it was before Jobs, in the Activity. */
const result = (id: string, more: object) => ({
  id, projectId: 'film', nodeId: 'anna', runId: null, kind: 'image', status: 'kept', origin: 'file', name: id, file: `${id}.png`, seed: 7,
  prompt: '', modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, createdAt: 0, position: 4, ...more,
})

/** A database of version 7, with every kind of Result there was. The user has just undone adding two of them. */
async function versionSeven(): Promise<string> {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  for (const step of [modelGroups, board, files, prototype, undoable, deletions, turns]) await old.exec(step)
  const added = [result('own-2', {}), result('copy-2', { modelName: 'Z Image', position: 5 })].map((after) => ({ table: 'results', id: after.id, before: null, after }))
  await old.exec(`
    UPDATE app_state SET schema_version = 7, revision = 9;
    INSERT INTO projects VALUES ('film', 'Film', 1);
    INSERT INTO nodes VALUES ('anna', 'film', 'image', 'Anna', 'red coat', 'z_image', '{}', 2, 0, 0, 2);
    INSERT INTO runs VALUES ('run', 'film', 'anna', 'running', 'image', 'Anna', 'red coat', 'z_image', 'Z Image', '{}', 2, '["z_image",{}]', 2, 0, 3);
    INSERT INTO results (id, project_id, node_id, run_id, kind, status, origin, name, seed, prompt, model_name, credits, created_at, position) VALUES
      ('made', 'film', 'anna', 'run', 'image', 'new', 'generated', 'Anna', 7, 'red coat', 'Z Image', 2, 0, 4),
      ('from the prototype', 'film', 'anna', null, 'image', 'new', 'generated', 'Anna', 7, 'red coat', 'Z Image', 3, 0, 5),
      ('copy', 'film', 'anna', null, 'image', 'kept', 'file', 'Anna', 7, 'red coat', 'Z Image', 0, 0, 6),
      ('own', 'film', 'anna', null, 'image', 'kept', 'file', 'me.png', 0, '', null, 0, 0, 7);
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state, undone_at)
      VALUES ('film', now(), '{"kind": "user"}', '["add_picture"]', 'add own-2', '${JSON.stringify(added)}', true, 'undone', 9);
  `)
  await old.close()
  return folder
}

it('marks everything generated before there were Jobs as practice, which no longer counts as used', async () => {
  const core = await openTestCore(await versionSeven())
  const { runs, jobs, results } = await rowsOf(core)
  expect(runs).toMatchObject([{ id: 'run', practice: true, state: 'interrupted', credits: 2 }])
  expect(jobs).toEqual([])
  expect(results.map(({ id, practice, jobId }) => [id, practice, jobId])).toEqual([
    ['made', true, null], ['from the prototype', true, null], ['copy', true, null], ['own', false, null],
  ])
  expect(creditsUsed(runs, jobs)).toBe(0)
  // What was undone before the upgrade comes back like all others.
  await redo(core, 'film')
  expect((await rowsOf(core)).results.flatMap(({ id, practice, jobId }) => (id.endsWith('-2') ? [[id, practice, jobId]] : []))).toEqual([
    ['own-2', false, null], ['copy-2', true, null],
  ])
})

it('knows of Runs and Results from before they said it which Action started or made them', async () => {
  const folder = await emptyFolder()
  const core = await openTestCore(folder)
  await core.close()
  const old = await PGlite.create(join(folder, 'database'))
  const ran = (id: string, resultId: string | null, modelId: string) => ({ table: 'runs', id, before: null, after: { ...run, id, resultId, modelId } })
  const all = [['a', null, 'z_image'], ['b', 'made', 'topaz_image'], ['c', 'made', 'video_background_remover']] as const
  await old.exec(`
    ALTER TABLE runs DROP COLUMN action;
    UPDATE app_state SET schema_version = 15;
    INSERT INTO projects (id, name, position) VALUES ('film', 'Film', 900);
    INSERT INTO runs (id, project_id, node_id, state, kind, name, prompt, model_id, model_name, settings, credits, made_from, count, started_at, position, practice, result_id) VALUES
      ${all.map(([id, resultId, modelId], at) => `('${id}', 'film', '', 'done', 'image', 'Anna', '', '${modelId}', '', '{}', 2, '["${modelId}",{}]', 1, 0, ${901 + at}, false, ${resultId ? `'${resultId}'` : 'null'})`).join()};
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state)
      VALUES ('film', now(), '{"kind": "user"}', '["generate"]', 'generate', '${JSON.stringify(all.map(([id, resultId, modelId]) => ran(id, resultId, modelId)))}', false, 'done');
  `)
  const sources = [null, { resultId: 'made' }, { resultId: 'made', moment: 2 }]
  for (const [at, cameFrom] of sources.entries()) {
    const made = { table: 'results', id: `r${at}`, before: null, after: { id: `r${at}`, modelId: 'image_background_remover', cameFrom } }
    await old.query('UPDATE results SET came_from = $1, model_id = $2 WHERE id = (SELECT id FROM results ORDER BY position OFFSET $3 LIMIT 1)', [cameFrom, made.after.modelId, at])
    await old.query(`UPDATE activity SET changes = changes || $1::jsonb WHERE project_id = 'film'`, [JSON.stringify([made])])
  }
  await old.close()
  const again = await openTestCore(folder)
  const known = ['generate', 'upscale_result', 'remove_background']
  expect((await rowsOf(again)).runs.filter(({ projectId }) => projectId === 'film').map(({ action }) => action)).toEqual(known)
  const [entry] = (await again.activity()).filter(({ projectId }) => projectId === 'film')
  const changed = (name: string) => entry!.changes.filter(({ table }) => table === name)
  expect(changed('runs')).toMatchObject(known.map((action) => ({ before: null, after: { action } })))
  // A frame of a video is made by no Run.
  const from = [null, { resultId: 'made', action: 'remove_background' }, { resultId: 'made', moment: 2 }]
  expect(changed('results').map(({ after }) => (after as { cameFrom: unknown }).cameFrom)).toEqual(from)
  expect((await rowsOf(again)).results.slice(0, 3).map(({ cameFrom }) => cameFrom)).toEqual(from)
})

it('brings back a Result that was undone before Results could have several files or be made out of others', async () => {
  const folder = await emptyFolder()
  const old = await PGlite.create(join(folder, 'database'))
  for (const step of [modelGroups, board, files, prototype, undoable, deletions, turns, jobs]) await old.exec(step)
  const own = result('own', { nodeId: '', jobId: null, practice: false })
  await old.exec(`
    UPDATE app_state SET schema_version = 8, revision = 3;
    INSERT INTO projects VALUES ('film', 'Film', 1);
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state, undone_at) VALUES ('film', now(), '{"kind": "user"}',
      '["add_file"]', 'add own', '${JSON.stringify([{ table: 'results', id: 'own', before: null, after: own }])}', true, 'undone', 3);
  `)
  await old.close()
  const core = await openTestCore(folder)
  await redo(core, 'film')
  expect((await rowsOf(core)).results).toEqual([{ ...own, parts: [], cameFrom: null }])
})

it('adds new fields to every row in the Activity, whatever became of its entry, because any of them can come back', async () => {
  const folder = await versionSeven()
  const old = await PGlite.create(join(folder, 'database'))
  const trashed = [{ table: 'results', id: 'own', before: result('own', {}), after: result('own', { status: 'trashed' }) }]
  await old.exec(`INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, state)
    VALUES ${['done', 'replaced'].map((state) => `('film', now(), '{"kind": "user"}', '["trash_result"]', 'trash own', '${JSON.stringify(trashed)}', true, '${state}')`).join(', ')}`)
  await old.close()
  await (await openTestCore(folder)).close()
  const now = await PGlite.create(join(folder, 'database'))
  const { rows } = await now.query<{ changes: { before: object | null; after: object }[] }>('SELECT changes FROM activity')
  await now.close()
  expect(rows).toHaveLength(3)
  for (const row of rows.flatMap(({ changes }) => changes.flatMap(({ before, after }) => [before, after])).filter((row) => row !== null)) {
    expect(row).toMatchObject({ jobId: null, practice: expect.any(Boolean), parts: [], cameFrom: null })
  }
})
