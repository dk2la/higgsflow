import { expect, it } from 'vitest'
import { AGENT, newDataFolder, newProject, NOON, openTestCore, USER } from './helper'
import { chat, entryOf, inDatabase, look, newest, offered, planned, redo, rowsOf, said, undo, undoPart } from './undoing'

/** Undoing what came from a message, mixed with other messages, with undo and redo, and with an Agent that still works. */

it('undoes nothing of a message that is still being worked on, and offers it once it was stopped or interrupted', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna')
  await said(first, film.id, ['m1', 'm2'], 'working')
  await entryOf(first, 'rename_node', { id: anna, name: 'Hanna' }, chat('m1'))
  await entryOf(first, 'write_text', { id: anna, text: 'red coat' }, chat('m2'))
  const refused = { ok: false, reason: 'The Agent is still working on this message. Stop it first, then undo what came from it.' }
  expect(await first.partToUndo(USER, { message: 'm1' })).toEqual(refused)
  expect(await first.undoPart(USER, { message: 'm1' }, '')).toEqual(refused)
  expect(await offered(first)).toEqual([])
  await said(first, film.id, ['m1'], 'stopped')
  expect(await offered(first)).toEqual(['m1'])
  // Sent again, it is worked on again, and what came from the first try belongs to it still.
  await said(first, film.id, ['m1'], 'working')
  await entryOf(first, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }, chat('m1'))
  expect(await offered(first)).toEqual([])
  await first.close()

  const core = await openTestCore(folder)
  expect(await offered(core)).toEqual(['m1', 'm2'])
  expect(await planned(core, { message: 'm1' })).toEqual({ undone: ['add Eva', 'rename Anna'], stays: {} })
  await undoPart(core, { message: 'm1' })
  expect((await film.board(core)).nodes).toMatchObject([{ name: 'Anna', text: 'red coat' }])
  expect(await core.partToUndo(AGENT, { message: 'm2' })).toEqual({ ok: false, reason: 'Only the user can do this. Ask them to do it in HiggsFlow.' })
  expect(await core.partToUndo(USER, { message: 'unknown' })).toEqual({ ok: false, reason: 'Nothing was changed for this message.' })
})

it('keeps the typing for two messages apart, and what the user typed meanwhile', async () => {
  let now = NOON
  const core = await openTestCore(undefined, { now: () => now })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'coat'), await film.add('image', 'Max', 'beard')]
  await said(core, film.id, ['m1', 'm2'])
  const type = (id: string, text: string, actor = USER) => { now += 1000; return entryOf(core, 'write_text', { id, text }, actor) }
  // Each a second after the other, which is one change if it is by one and the same.
  const [one, more] = [await type(anna, 'red coat', chat('m1')), await type(anna, 'red coat, rain', chat('m1'))]
  expect(more).toBe(one)
  await type(anna, 'red coat, snow', chat('m2'))
  await type(max, 'grey beard', chat('m1'))
  await type(max, 'long grey beard')
  await type(max, 'long white beard', chat('m1'))
  expect(await newest(core, film.id, 5)).toEqual([
    'done: change the text of Max', 'done: change the text of Max', 'done: change the text of Max', 'done: change the text of Anna', 'done: change the text of Anna',
  ])
  // Of Max's text only the last change can go back, because the user typed on after the first.
  const { undone, stays } = await look(core, { message: 'm1' })
  expect([undone.length, stays.map(({ why }) => why)]).toEqual([1, [['Later, you changed the text of "Max".'], ['Later, Claude Code (chat) changed the text of "Anna".']]])
  await undoPart(core, { message: 'm1' })
  expect((await film.board()).nodes).toMatchObject([{ text: 'red coat, snow' }, { text: 'long grey beard' }])
  await undoPart(core, { message: 'm2' })
  await undoPart(core, { message: 'm1' })
  expect((await film.board()).nodes).toMatchObject([{ text: 'coat' }, { text: 'long grey beard' }])
})

it('brings back what the Agent undid for the message, and takes back what it redid', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  await said(core, film.id, ['m1', 'm2', 'm3'])
  const name = await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' }, chat('m1'))
  const text = await entryOf(core, 'write_text', { id: anna, text: 'red coat' })
  const before = await rowsOf(core)
  // It changes its mind about everything there was, also about what the user did.
  for (const step of [text, name]) expect(await core.undoStep(chat('m2'), step)).toMatchObject({ ok: true })
  expect(await offered(core)).toEqual(['m2'])
  const undone = await rowsOf(core)
  await undoPart(core, { message: 'm2' })
  expect(await rowsOf(core)).toEqual(before)
  await undo(core, film.id)
  expect(await rowsOf(core)).toEqual(undone)
  expect(await offered(core)).toEqual(['m2'])

  await entryOf(core, 'rename_node', { id: anna, name: 'Eva' }, chat('m2'))
  expect(await planned(core, { message: 'm2' })).toEqual({ undone: ['rename Anna', 'undo: change the text of Hanna', 'undo: rename Anna'], stays: {} })
  await undoPart(core, { message: 'm2' })
  expect(await rowsOf(core)).toEqual(before)
  expect(await newest(core, film.id, 5)).toEqual([
    'done: take back 3 changes by Claude Code (chat)', 'replaced: rename Anna', 'replaced: take back 2 changes by Claude Code (chat)',
    'done: change the text of Hanna', 'done: rename Anna',
  ])
  // What it did itself and then undid leaves nothing to undo.
  const eva = await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }, chat('m3'))
  await core.undoStep(chat('m3'), eva)
  expect(await offered(core)).toEqual(['m1'])

  // The user undoes the message, and the Agent brings that back for the next one.
  await undo(core, film.id)
  await redo(core, film.id)
  const last = await entryOf(core, 'write_text', { id: anna, text: 'blue coat' })
  await undo(core, film.id)
  expect(await core.redoStep(chat('m3'), last)).toMatchObject({ ok: true })
  expect(await planned(core, { message: 'm3' })).toEqual({ undone: ['redo: change the text of Hanna'], stays: {} })
  await undoPart(core, { message: 'm3' })
  expect((await film.node(anna)).text).toBe('red coat')
})

it('is undone from the Activity as a whole too, and an Agent goes back over it as one step', async () => {
  const core = await openTestCore()
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const [anna, tree] = [await film.add('image', 'Anna'), await other.add('image', 'Tree')]
  await said(core, film.id, ['m1'])
  await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' }, chat('m1'))
  await entryOf(core, 'rename_node', { id: tree, name: 'Oak' }, chat('m1'))
  const names = async () => [(await film.node(anna)).name, (await other.node(tree)).name]
  const { entry } = await undoPart(core, { message: 'm1' })
  expect(await names()).toEqual(['Anna', 'Tree'])
  // Other things came later in both.
  await film.add('image', 'Max')
  await other.add('image', 'Bush')
  const part = { entries: [entry!] }
  expect((await look(core, part)).undone.map(({ projectId }) => projectId).toSorted()).toEqual([film.id, other.id].toSorted())
  await undoPart(core, part)
  expect(await names()).toEqual(['Hanna', 'Oak'])
  expect([(await newest(core, film.id, 1))[0], (await newest(core, other.id, 1))[0]]).toEqual([
    'done: bring back "rename Anna" and 1 change elsewhere', 'done: bring back "rename Tree" and 1 change elsewhere',
  ])
  expect(await offered(core)).toEqual(['m1'])
  await undoPart(core, { message: 'm1' })
  expect(await names()).toEqual(['Anna', 'Tree'])

  const steps = await Promise.all([film.id, other.id].map(async (id) => (await core.activityOf(id, 1))[0]!.id))
  await other.act('move_nodes', { nodes: [{ id: tree, x: 1, y: 1 }] })
  expect(await core.undoStep(AGENT, steps[1]!)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Only the newest change can be undone/) })
  expect(await core.undoStep(AGENT, steps[0]!)).toMatchObject({ ok: true, result: { nodeIds: [anna], staysIn: [other.id] } })
  expect(await names()).toEqual(['Hanna', 'Tree'])
})

it('finds quickly what can be undone in a long conversation after thousands of changes', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna')
  const ids = Array.from({ length: 200 }, (_, index) => `m${index}`)
  await said(first, film.id, ids)
  await first.close()
  await inDatabase(folder, `
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, turns)
      SELECT '${film.id}', now(), CASE WHEN n % 2 = 0 THEN '{"kind":"user"}'::jsonb ELSE jsonb_build_object('kind', 'agent', 'name', 'Claude Code (chat)', 'message', 'm' || n % 200) END,
        '["move_nodes"]', 'move Anna', jsonb_build_array(jsonb_build_object('table', 'nodes', 'id', '${anna}', 'before', jsonb_build_object('text', repeat('x', 1000)), 'after', null)), true,
        CASE WHEN n % 10 = 0 THEN '[{"what":"undone","actor":{"kind":"user"},"at":0},{"what":"redone","actor":{"kind":"user"},"at":0}]'::jsonb ELSE '[]' END
      FROM generate_series(1, 5000) AS n;
  `)
  const core = await openTestCore(folder)
  // By then the backup of the start is made.
  await offered(core)
  const start = performance.now()
  expect(await offered(core)).toHaveLength(100)
  // Usually some hundredths of a second. The window asks after every change, and nothing else is done meanwhile.
  expect(performance.now() - start).toBeLessThan(3000)
})
