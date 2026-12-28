import { readFile, unlink } from 'node:fs/promises'
import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { stepsOf } from '../../src/shared/changes'
import { accepted, AGENT, ENOUGH, newDataFolder, newProject, NOON, openTestCore, pictureFile, testGenerator, USER } from './helper'
import { fullProject, inDatabase, next, redo, rowsOf, undo } from './undoing'

const reason = async (outcome: ReturnType<Core['undo']>) => { const done = await outcome; return done.ok ? 'done' : done.reason }

it('goes back through one Project, newest first, and forward again until something new is done', async () => {
  const core = await openTestCore()
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const anna = await film.add('image', 'Anna')
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await other.add('text', 'Elsewhere')
  await accepted(core, 'delete_model_group', { id: 'anime' })
  const elsewhere = [await other.board(), (await rowsOf(core)).modelGroups]

  expect(await undo(core, film.id)).toEqual({ nodeIds: [anna] })
  expect((await film.node(anna)).name).toBe('Anna')
  expect(await undo(core, film.id)).toEqual({ nodeIds: [] })
  expect((await film.board()).nodes).toEqual([])
  expect(await reason(core.undo(USER, film.id))).toBe('There is nothing to undo.')
  expect(await next(core, film.id)).toEqual([null, 'add Anna'])
  await redo(core, film.id)
  expect(await next(core, film.id)).toEqual(['add Anna', 'rename Anna'])
  expect([await other.board(), (await rowsOf(core)).modelGroups]).toEqual(elsewhere)

  await film.act('move_nodes', { nodes: [{ id: anna, x: 1, y: 1 }] })
  expect(await next(core, film.id)).toEqual(['move Anna', null])
  expect(await reason(core.redo(USER, film.id))).toBe('There is nothing to redo.')
  // The record of what was done stays.
  expect((await core.activity()).filter((entry) => entry.projectId === film.id).map(({ summary, state }) => [summary, state])).toEqual([
    ['move Anna', 'done'], ['rename Anna', 'replaced'], ['add Anna', 'done'], ['create Film', 'done'],
  ])
  await undo(core, null)
  expect((await rowsOf(core)).modelGroups.map(({ id }) => id)).toContain('anime')
  expect(await reason(core.undo(USER, 'nowhere'))).toBe('This Project no longer exists.')
})

it('undoes after a restart what was done before it', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna')
  await film.act('delete_nodes', { ids: [anna] })
  await first.close()
  const core = await openTestCore(folder)
  expect(await next(core, film.id)).toEqual(['delete Anna', null])
  expect(await undo(core, film.id)).toEqual({ nodeIds: [anna] })
  expect((await film.board(core)).nodes).toHaveLength(1)
})

it('tells listeners what an undo changed and what can be undone next', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const { revision } = await core.snapshot()
  const heard: unknown[] = []
  core.onChange((change) => heard.push(change))
  await undo(core, film.id, AGENT)
  expect(heard).toMatchObject([{
    revision: revision + 1, actor: AGENT, written: [{ table: 'nodes', id: anna, row: null }],
    steps: { projectId: film.id, undo: null, redo: { summary: 'add Anna' } },
  }])
})

it('takes back several Actions sent as one together', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()]
  await core.runTogether(USER, [
    { action: 'add_node', input: { id: a, projectId: film.id, kind: 'text', x: 0, y: 0 } },
    { action: 'add_node', input: { id: b, projectId: film.id, kind: 'image', x: 0, y: 0 } },
    { action: 'link', input: { from: a, to: b } },
  ])
  await undo(core, film.id)
  expect((await film.board()).nodes).toEqual([])
  expect((await redo(core, film.id)).nodeIds.toSorted()).toEqual([a, b].toSorted())
  expect(await film.links()).toEqual(['Text > prompt of Image'])
})

it('brings back what a Link or an Asset replaced, and says which Node changed', async () => {
  const core = await openTestCore()
  const { film, scene, max, second } = await fullProject(core)
  const links = await film.links()
  await film.act('link', { from: max, to: scene, port: 'start_image' })
  expect(await film.links()).not.toEqual(links)
  expect(await undo(core, film.id)).toEqual({ nodeIds: [scene] })
  expect(await film.links()).toEqual(links)
  await film.act('put_in_port', { nodeId: scene, resultId: second, port: 'start_image' })
  expect(await film.links()).toHaveLength(links.length - 1)
  await undo(core, film.id)
  expect(await film.links()).toEqual(links)
})

it('leaves generated Results in the Project when their Node is taken away, in the Trash unless kept', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const id = crypto.randomUUID()
  await core.runTogether(USER, [
    { action: 'add_node', input: { id, projectId: film.id, kind: 'image', name: 'Anna', x: 0, y: 0 } },
    { action: 'write_text', input: { id, text: 'red coat' } },
    { action: 'change_variants', input: { id, variants: 2 } },
  ])
  await film.generate(id)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  // Generating is passed over.
  await undo(core, film.id)
  expect((await film.board()).nodes).toEqual([])
  expect(await film.results()).toEqual(['Anna: trashed'])
  await redo(core, film.id)
  expect(await film.results()).toEqual(['Anna: new'])
  await undo(core, film.id)
  // One that arrives now belongs to a Node that is gone.
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: trashed', 'Anna: trashed'])
  // Its arrival does not prevent redoing.
  await redo(core, film.id)
  expect(await film.results()).toEqual(['Anna: new', 'Anna: trashed'])
})

it('moves a Result that arrived after an undo to the Trash when deleting its Node is redone', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.generate(anna)
  await film.act('delete_nodes', { ids: [anna] })
  await undo(core, film.id)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await redo(core, film.id)
  expect(await film.results()).toEqual(['Anna: trashed'])
  await undo(core, film.id)
  expect(await film.results()).toEqual(['Anna: new'])
})

it('takes typing in one field as one change, when it is by one actor and within a short time', async () => {
  let now = NOON
  const core = await openTestCore(undefined, { now: () => now })
  const film = await newProject(core)
  const style = await film.add('text', 'Style', 'rain')
  now += 3_600_000
  const entries = async () => (await core.activity()).length
  const before = await entries()
  for (const text of ['s', 'sn', 'snow']) {
    await film.act('write_text', { id: style, text })
    now += 20_000
  }
  expect(await entries()).toBe(before + 1)
  await undo(core, film.id)
  expect((await film.node(style)).text).toBe('rain')
  await redo(core, film.id)
  expect((await film.node(style)).text).toBe('snow')

  // Another field, another actor and a long pause each begin a new change.
  await film.act('rename_node', { id: style, name: 'Look' })
  await film.act('write_text', { id: style, text: 'snow, dusk' })
  await accepted(core, 'write_text', { id: style, text: 'snow, dawn' }, AGENT)
  now += 3_600_000
  await accepted(core, 'write_text', { id: style, text: 'fog' }, AGENT)
  expect(await entries()).toBe(before + 5)
  await undo(core, film.id)
  await undo(core, film.id)
  expect((await film.node(style)).text).toBe('snow, dusk')
  // An undo ends the typing before it.
  await film.act('write_text', { id: style, text: 'snow, dusk, tram' })
  await undo(core, film.id)
  expect((await film.node(style)).text).toBe('snow, dusk')
})

it('keeps nothing to undo when the typing ended where it began, and tells different settings apart', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', '', 'gpt_image_2_5')
  const waiting = await next(core, film.id)
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await film.act('rename_node', { id: anna, name: 'Anna' })
  expect(await next(core, film.id)).toEqual(waiting)
  await film.act('change_setting', { id: anna, name: 'aspect_ratio', value: '16:9' })
  await film.act('change_setting', { id: anna, name: 'resolution', value: '2k' })
  await undo(core, film.id)
  expect((await film.node(anna)).settings).toEqual({ aspect_ratio: '16:9' })
})

it('does not take back what somebody else did a moment ago and the user has not seen', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const seen = stepsOf((await core.snapshot()).steps, film.id).undo!.id
  await accepted(core, 'rename_node', { id: anna, name: 'Hanna' }, AGENT)
  expect(await reason(core.undo(USER, film.id, seen))).toBe('Claude Code just did something else: rename Anna. Undo again to take that back.')
  expect((await film.node(anna)).name).toBe('Hanna')
  await film.act('move_nodes', { nodes: [{ id: anna, x: 1, y: 1 }] })
  expect(await reason(core.undo(USER, film.id, seen))).toBe('done') // the user's own
  expect((await film.node(anna)).x).toBe(0)
})

/** Makes undo pass over the newest entry of each Project, as it does over what an older version could not undo. */
const PASS_OVER = 'UPDATE activity SET undoable = false WHERE id IN (SELECT max(id) FROM activity GROUP BY project_id)'

it('refuses to undo over a later change that stays, changes nothing, and goes on with the change before it', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna', 'red coat')
  const style = await film.add('text', 'Style')
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await film.act('rename_node', { id: style, name: 'Look' })
  await accepted(first, 'rename_node', { id: anna, name: 'Joanna' }, AGENT)
  await first.close()
  await inDatabase(folder, PASS_OVER)

  const core = await openTestCore(folder)
  await undo(core, film.id) // the name of the text
  const before = await rowsOf(core)
  const changes: unknown[] = []
  core.onChange((change) => changes.push(change))
  expect(await reason(core.undo(USER, film.id))).toBe(
    'Undoing "rename Anna" would damage a later change, so nothing was done. Undo again to take back the change before it.',
  )
  expect(await rowsOf(core)).toEqual(before)
  // The window learns what is next.
  expect(changes).toMatchObject([{ written: [], steps: { undo: { summary: 'add Style' }, redo: { summary: 'rename Style' } } }])
  await undo(core, film.id)
  await undo(core, film.id)
  expect((await film.board(core)).nodes).toMatchObject([{ name: 'Joanna', text: '' }])
  // She cannot be taken away either, and then there is nothing more.
  expect(await reason(core.undo(USER, film.id))).toMatch(/^Undoing "add Anna" would damage a later change/)
  expect(await reason(core.undo(USER, film.id))).toBe('There is nothing to undo.')
  expect((await redo(core, film.id)).nodeIds).toEqual([anna])
})

it('refuses to redo what does not fit any more, and goes on with the change after it', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const anna = await film.add('image', 'Anna')
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await film.act('write_text', { id: anna, text: 'red coat' })
  await undo(first, film.id)
  await undo(first, film.id)
  await first.close()
  await inDatabase(folder, `UPDATE nodes SET name = 'Joanna' WHERE name = 'Anna' AND project_id = '${film.id}'`)
  const core = await openTestCore(folder)
  expect(await reason(core.redo(USER, film.id))).toBe(
    'Redoing "rename Anna" would damage a later change, so nothing was done. Redo again to bring back the change after it.',
  )
  await redo(core, film.id)
  expect((await film.board(core)).nodes).toMatchObject([{ name: 'Joanna', text: 'red coat' }])
  expect(await reason(core.redo(USER, film.id))).toBe('There is nothing to redo.')
})

it('refuses an undo that would make a loop, fill a Port twice or make a text too long', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const loop = await newProject(first)
  const [a, b] = [await loop.add('text', 'A', 'a'), await loop.add('text', 'B', 'b')]
  await loop.act('unlink', { ids: [(await loop.act('link', { from: a, to: b })).id] })
  await loop.act('link', { from: b, to: a })

  const port = await newProject(first, 'Port')
  const [x, y] = [await port.add('image', 'X', 'x'), await port.add('image', 'Y', 'y')]
  const scene = await port.add('video', 'Scene', 'push', 'kling3_0')
  await port.act('unlink', { ids: [(await port.act('link', { from: x, to: scene, port: 'start_image' })).id] })
  await port.act('link', { from: y, to: scene, port: 'start_image' })

  const long = await newProject(first, 'Long')
  const [one, two] = [await long.add('text', 'One', 'x'.repeat(200_000)), await long.add('text', 'Two', 'y'.repeat(100_000))]
  const anna = await long.add('image', 'Anna')
  await long.act('link', { from: one, to: anna })
  await long.act('write_text', { id: one, text: 'short' })
  await long.act('link', { from: two, to: anna })
  await first.close()
  await inDatabase(folder, PASS_OVER)

  const core = await openTestCore(folder)
  expect(await reason(core.undo(USER, loop.id))).toMatch(/^Undoing "unlink A from B" would damage a later change, so nothing was done\./)
  expect(await reason(core.undo(USER, port.id))).toMatch(/^Undoing "unlink X from Scene" would damage a later change, so nothing was done\./)
  expect(await reason(core.undo(USER, long.id))).toMatch(/^Undoing "change the text of One" would damage a later change, so nothing was done\./)
  expect((await long.board(core)).nodes[0]!.text).toBe('short')
})

it('takes back what was sent together with generating, and leaves the Run and its Results alone', async () => {
  const fake = testGenerator()
  const folder = await newDataFolder()
  let core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  await film.act('rename_node', { id: max, name: 'Tom' })
  await undo(core, film.id)
  // Generating alone changes nothing on the Board, so what was undone can still be redone.
  await film.generate(max)
  expect(await next(core, film.id)).toEqual(['change the text of Max', 'rename Max'])
  await fake.finish('Max')
  await expect.poll(() => film.results()).toEqual(['Max: new'])

  expect(await core.runTogether(AGENT, [
    { action: 'write_text', input: { id: anna, text: 'blue coat' } }, { action: 'generate', input: { id: anna, credits: ENOUGH } },
    { action: 'change_variants', input: { id: anna, variants: 2 } },
  ])).toMatchObject({ ok: true })
  expect(await next(core, film.id)).toEqual(['change the text of Anna and 2 more changes', null])
  expect(await undo(core, film.id)).toEqual({ nodeIds: [anna] })
  expect(await film.node(anna)).toMatchObject({ text: 'red coat', variants: 1 })
  expect((await rowsOf(core)).runs).toMatchObject([{ name: 'Max' }, { name: 'Anna', state: 'running', prompt: 'blue coat' }])
  // What is paid for still arrives, and does not come between undo and redo.
  await fake.finish('Anna')
  await expect.poll(async () => (await rowsOf(core)).runs.map(({ state }) => state)).toEqual(['done', 'done'])
  expect(await film.results()).toEqual(['Max: new', 'Anna: new'])
  const runs = (await rowsOf(core)).runs
  await core.close()

  core = await openTestCore(folder, { generator: fake.generator })
  await redo(core, film.id)
  expect((await film.board(core)).nodes[0]).toMatchObject({ text: 'blue coat', variants: 2 })
  await undo(core, film.id)
  expect((await film.board(core)).nodes[0]).toMatchObject({ text: 'red coat', variants: 1 })
  expect((await rowsOf(core)).runs).toEqual(runs)
  expect(await film.results(core)).toEqual(['Max: new', 'Anna: new'])
  // Nothing was generated once more.
  expect(fake.sent.map(({ name }) => name)).toEqual(['Max', 'Anna'])
})

it('takes a Node away that was added and generated as one, and brings it back with what arrived', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const id = crypto.randomUUID()
  await core.runTogether(AGENT, [
    { action: 'add_node', input: { id, projectId: film.id, kind: 'image', name: 'Anna', x: 0, y: 0 } },
    { action: 'write_text', input: { id, text: 'red coat' } }, { action: 'generate', input: { id, credits: ENOUGH } },
  ])
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await undo(core, film.id)
  expect((await film.board()).nodes).toEqual([])
  expect(await film.results()).toEqual(['Anna: trashed'])
  await redo(core, film.id)
  expect((await film.board()).nodes).toMatchObject([{ name: 'Anna', text: 'red coat' }])
  expect(await film.results()).toEqual(['Anna: new'])
  expect((await rowsOf(core)).runs).toMatchObject([{ state: 'done' }])
})

it('says in the Activity who undid and redid something, and when', async () => {
  let now = NOON
  const folder = await newDataFolder()
  let core = await openTestCore(folder, { now: () => now })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  await film.act('write_text', { id: anna, text: 'red' })
  const turns = async () => (await core.activity(1))[0]!.turns
  expect(await turns()).toEqual([])
  now += 1000
  await undo(core, film.id, AGENT)
  now += 1000
  await redo(core, film.id)
  await core.close()
  core = await openTestCore(folder, { now: () => now })
  expect(await turns()).toEqual([{ what: 'undone', actor: AGENT, at: NOON + 1000 }, { what: 'redone', actor: USER, at: NOON + 2000 }])
  // More typing right after does not become part of what somebody undid and redid.
  await accepted(core, 'write_text', { id: anna, text: 'red coat' })
  expect(await turns()).toEqual([])
  expect((await core.activity(2))[1]!.turns).toHaveLength(2)
})

it('keeps the file of an added picture for redo, and gives its name to no other Result meanwhile', async () => {
  const fake = testGenerator()
  const folder = await newDataFolder()
  let core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.generate(anna)
  const own = await pictureFile('own.png')
  const { id } = await film.act('add_file', { nodeId: anna, path: own })
  const path = (await core.fileOf(id))!
  await undo(core, film.id)
  expect(await core.fileOf(id)).toBeNull()
  expect(await readFile(path)).toEqual(await readFile(own))
  await redo(core, film.id)
  expect(await core.fileOf(id)).toBe(path)
  await undo(core, film.id)

  // Deleted in Finder while undone. What arrives now must not turn up as the user's picture.
  await unlink(path)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await core.close()
  core = await openTestCore(folder)
  await redo(core, film.id)
  const files = (await film.board(core)).results.map((result) => [result.name, result.file])
  expect(files).toEqual([['own.png', 'Anna.png'], ['Anna', 'Anna 2.png']])
  expect(await core.missingFiles(film.id)).toMatchObject([{ resultId: id }])
})

it('still reads, undoes and redoes a picture that was added when that Action had another name', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const film = await newProject(core)
  await film.picture(await film.add('image', 'Anna'), 'own.png')
  await core.close()
  await inDatabase(folder, `UPDATE activity SET actions = '["add_picture"]' WHERE actions ? 'add_file'`)

  const again = await openTestCore(folder)
  expect((await again.activity(1))[0]).toMatchObject({ actions: ['add_picture'], summary: 'add own.png to Anna', actor: USER })
  await undo(again, film.id)
  expect(await film.results(again)).toEqual([])
  await redo(again, film.id)
  expect(await film.results(again)).toEqual(['own.png: kept'])
})
