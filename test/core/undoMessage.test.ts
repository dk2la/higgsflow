import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { waits } from './asking'
import { macWithTrash, projectNames } from './deleting'
import { accepted, newDataFolder, newProject, openTestCore, testGenerator, USER } from './helper'
import { chat, entryOf, inDatabase, look, newest, next, offered, planned, redo, rowsOf, said, undo, undoPart } from './undoing'

/** Undoing everything that came from one message of the chat, in all Projects at once. */

it('takes back at once what came from a message in several Projects and the Model groups, as one step, also after a restart', async () => {
  const folder = await newDataFolder()
  let core = await openTestCore(folder)
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const [anna, tree] = [await film.add('image', 'Anna', 'red coat'), await other.add('image', 'Tree')]
  await said(core, film.id, ['m1', 'm2', 'm3'])
  const before = await rowsOf(core)
  expect(await offered(core)).toEqual([])

  await entryOf(core, 'write_text', { id: anna, text: 'blue coat' }, chat('m1'))
  await entryOf(core, 'rename_node', { id: tree, name: 'Oak' }, chat('m1'))
  await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }, chat('m1'))
  await entryOf(core, 'change_model_group', { id: 'videos', name: 'Clips' }, chat('m1'))
  const changed = await rowsOf(core)
  expect(await offered(core)).toEqual(['m1'])
  await core.close()

  core = await openTestCore(folder)
  expect(await offered(core)).toEqual(['m1'])
  const { undone, stays } = await look(core, { message: 'm1' })
  expect([undone.map(({ summary, projectId }) => [summary, projectId]), stays]).toEqual([[
    ['rename Video gens', null], ['add Eva', film.id], ['rename Tree', other.id], ['change the text of Anna', film.id],
  ], []])
  await undoPart(core, { message: 'm1' })
  expect(await rowsOf(core)).toEqual(before)
  expect(await offered(core)).toEqual([])
  expect(await core.partToUndo(USER, { message: 'm1' })).toEqual({ ok: false, reason: 'All of this is undone already.' })
  // Each Project tells of its own part of it.
  expect(await newest(core, film.id, 3)).toEqual(['done: take back 2 changes by Claude Code (chat) and 2 changes elsewhere', 'replaced: add Eva', 'replaced: change the text of Anna'])
  expect(await newest(core, other.id, 2)).toEqual(['done: take back "rename Tree" and 3 changes elsewhere', 'replaced: rename Tree'])
  expect((await newest(core, null, 1))[0]).toBe('done: take back "rename Video gens" and 3 changes elsewhere')
  await core.close()

  // One step from wherever the user is, and what every window hears fits together.
  core = await openTestCore(folder)
  const heard: number[] = []
  core.onChange(({ revision }) => heard.push(revision))
  const { revision } = await core.snapshot()
  await undo(core, other.id)
  expect(await rowsOf(core)).toEqual(changed)
  expect(heard).toEqual([revision + 1, revision + 2, revision + 3])
  expect(await offered(core)).toEqual(['m1'])
  expect(await next(core, film.id)).toEqual(['add Eva', 'take back 2 changes by Claude Code (chat) and 2 changes elsewhere'])
  await redo(core, film.id)
  expect(await rowsOf(core)).toEqual(before)
  await undo(core, null)
  expect(await rowsOf(core)).toEqual(changed)
})

/** Two Projects in which the Agent did something for the message "m1": it renamed Anna in the first, and Tree in the other. */
async function reached(core: Core) {
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const [anna, tree] = [await film.add('image', 'Anna'), await other.add('image', 'Tree')]
  await said(core, film.id, ['m1'])
  await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' }, chat('m1'))
  await entryOf(core, 'rename_node', { id: tree, name: 'Oak' }, chat('m1'))
  const names = async () => [(await film.node(anna)).name, (await other.node(tree)).name]
  return { film, other, anna, tree, names }
}
const TAKEN_BACK = ['take back "rename Anna" and 1 change elsewhere', 'take back "rename Tree" and 1 change elsewhere']

it('names first what stays in any of the Projects: what was generated or approved, what others built on, and Projects', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const { film, other, anna, tree, names } = await reached(core)
  const agent = chat('m1')
  await film.act('write_text', { id: anna, text: 'red coat' })
  // The user approves it after the Agent has said its last word.
  const approval = waits(await core.run(agent, 'generate', { id: anna, credits: 100 }))
  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  await fake.finish('Hanna')
  await expect.poll(() => film.results()).toEqual(['Hanna: new'])
  const made = await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }, agent)
  const eva = (await film.board()).nodes.find(({ name }) => name === 'Eva')!.id
  await film.act('move_nodes', { nodes: [{ id: eva, x: 9, y: 9 }] })
  await other.act('rename_node', { id: tree, name: 'Birch' })
  const short = await accepted<{ id: string }>(core, 'create_project', { name: 'Short' }, agent)
  await entryOf(core, 'add_node', { projectId: short.id, kind: 'text', name: 'Idea', x: 0, y: 0 }, agent)

  expect(await planned(core, { message: 'm1' })).toEqual({
    undone: ['add Idea', 'rename Anna'],
    stays: {
      'create Short': ['A Project is not removed by undo. Delete it instead.'],
      'add Eva': ['Later, you moved "Eva".'],
      'generate Hanna': ['Its Credits are spent, and what was generated stays.'],
      'rename Tree': ['Later, you renamed "Birch".'],
    },
  })
  expect((await look(core, { message: 'm1' })).stays.find(({ id }) => id === made)!.projectId).toBe(film.id)
  await undoPart(core, { message: 'm1' })
  expect(await names()).toEqual(['Anna', 'Birch'])
  expect(await film.results()).toEqual(['Hanna: new'])
  expect(await projectNames(core)).toContain('Short')
  // What was built on may be undone one day, so it is offered still. What was only generated is not.
  expect(await offered(core)).toEqual(['m1'])
  await undo(core, film.id)
  await said(core, film.id, ['m2'])
  expect(await core.approve(USER, waits(await core.run(chat('m2'), 'generate', { id: anna, credits: 100 })).id)).toEqual({ ok: true })
  expect(await offered(core)).toEqual(['m1'])
  expect(await planned(core, { message: 'm2' })).toEqual({ undone: [], stays: { 'generate Hanna': ['Its Credits are spent, and what was generated stays.'] } })
})

it('leaves an Approval that waits as it is, which can still be answered', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const { film, anna } = await reached(core)
  await film.act('write_text', { id: anna, text: 'red coat' })
  const { id } = waits(await core.run(chat('m1'), 'generate', { id: anna, credits: 100 }))
  await undoPart(core, { message: 'm1' })
  expect(core.approvals()).toMatchObject([{ id, message: 'm1' }])
  expect(await core.approve(USER, id)).toEqual({ ok: true })
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
})

it('undoes nothing anywhere when something changed in one Project after the user looked, and shows all of it anew', async () => {
  const core = await openTestCore()
  const { film, other, tree, names } = await reached(core)
  const { seen } = await look(core, { message: 'm1' })
  await other.act('rename_node', { id: tree, name: 'Birch' })
  const before = await rowsOf(core)
  const now = await look(core, { message: 'm1' })
  expect(await core.undoPart(USER, { message: 'm1' }, seen)).toEqual({ ok: false, reason: 'Something changed meanwhile, so nothing was undone. This is what would happen now.', part: now })
  expect(await rowsOf(core)).toEqual(before)
  expect([now.undone, now.stays]).toMatchObject([[{ summary: 'rename Anna', projectId: film.id }], [{ summary: 'rename Tree', projectId: other.id, why: ['Later, you renamed "Birch".'] }]])
  // The Agent may also have gone on.
  await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }, chat('m1'))
  expect(await core.undoPart(USER, { message: 'm1' }, now.seen)).toMatchObject({ ok: false, part: { undone: [{ summary: 'add Eva' }, { summary: 'rename Anna' }] } })
  await undoPart(core, { message: 'm1' })
  expect(await names()).toEqual(['Anna', 'Birch'])
  // Nothing of it is elsewhere, so nothing says so.
  expect((await newest(core, film.id, 1))[0]).toBe('done: take back 2 changes by Claude Code (chat)')
})

it('takes the undo back only where it comes next, and says where it stays', async () => {
  const core = await openTestCore()
  const { film, other, tree, names } = await reached(core)
  await undoPart(core, { message: 'm1' })
  await other.act('move_nodes', { nodes: [{ id: tree, x: 7, y: 7 }] })
  expect(await undo(core, film.id)).toMatchObject({ staysIn: [other.id] })
  expect(await names()).toEqual(['Hanna', 'Tree'])
  expect(await offered(core)).toEqual(['m1'])
  // There it is a step like any other.
  await undo(core, other.id)
  expect(await undo(core, other.id)).not.toHaveProperty('staysIn')
  expect(await names()).toEqual(['Hanna', 'Oak'])
  // Both are undone now, so they are redone as one again.
  expect(await redo(core, film.id)).not.toHaveProperty('staysIn')
  expect(await names()).toEqual(['Anna', 'Tree'])

  // Something new there ends that it can be redone, but not here.
  await undo(core, film.id)
  await other.act('move_nodes', { nodes: [{ id: tree, x: 8, y: 8 }] })
  expect(await redo(core, film.id)).toMatchObject({ staysIn: [other.id] })
  expect(await names()).toEqual(['Anna', 'Oak'])
  expect(await planned(core, { message: 'm1' })).toEqual({ undone: ['rename Tree'], stays: {} })
})

it('takes nothing back when it does not fit in another Project, names that, and leaves it out the next time', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const { film, other, tree } = await reached(first)
  await undoPart(first, { message: 'm1' })
  await other.act('rename_node', { id: tree, name: 'Birch' })
  await first.close()
  // Undo passes over that, as over what an older version could not undo.
  await inDatabase(folder, `UPDATE activity SET undoable = false WHERE id = (SELECT max(id) FROM activity)`)
  const core = await openTestCore(folder)
  expect(await next(core, film.id)).toEqual([TAKEN_BACK[0], null])
  expect(await core.undo(USER, film.id)).toEqual({
    ok: false, reason: `Undoing "${TAKEN_BACK[1]}" would damage a later change in "Other", so nothing was done. Undo again to leave that out.`,
  })
  const now = async () => (await rowsOf(core)).nodes.filter(({ projectId }) => [film.id, other.id].includes(projectId)).map(({ name }) => name).toSorted()
  expect(await now()).toEqual(['Anna', 'Birch'])
  expect(await undo(core, film.id)).toMatchObject({ staysIn: [other.id] })
  expect(await now()).toEqual(['Birch', 'Hanna'])
})

it('goes on without a Project that was deleted since', async () => {
  const { core } = await macWithTrash()
  const { film, other, anna } = await reached(core)
  await accepted(core, 'delete_project', { id: other.id })
  expect(await planned(core, { message: 'm1' })).toEqual({ undone: ['rename Anna'], stays: { 'rename Tree': ['Its Project was deleted.'] } })
  await undoPart(core, { message: 'm1' })
  expect((await film.node(anna)).name).toBe('Anna')
  // Nothing of what is left can ever be undone.
  expect(await offered(core)).toEqual([])

  const third = await newProject(core, 'Third')
  await entryOf(core, 'rename_node', { id: await third.add('image', 'Fox'), name: 'Red fox' }, chat('m1'))
  await undo(core, film.id)
  await undoPart(core, { message: 'm1' })
  await accepted(core, 'delete_project', { id: third.id })
  expect(await undo(core, film.id)).not.toHaveProperty('staysIn')
  expect((await film.node(anna)).name).toBe('Hanna')
})
