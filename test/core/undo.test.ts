import { readFile, unlink } from 'node:fs/promises'
import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { stepsOf } from '../../src/shared/changes'
import { accepted, AGENT, newDataFolder, newProject, NOON, openTestCore, pictureFile, testGenerator, USER } from './helper'
import { fullProject, next, redo, rowsOf, undo } from './undoing'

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
  await film.act('generate', { id })
  fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  // Generating is passed over.
  await undo(core, film.id)
  expect((await film.board()).nodes).toEqual([])
  expect(await film.results()).toEqual(['Anna: trashed'])
  await redo(core, film.id)
  expect(await film.results()).toEqual(['Anna: new'])
  await undo(core, film.id)
  // One that arrives now belongs to a Node that is gone.
  fake.finish('Anna')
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
  await film.act('generate', { id: anna })
  await film.act('delete_nodes', { ids: [anna] })
  await undo(core, film.id)
  fake.finish('Anna')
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

it('refuses to undo over a later change that cannot be undone, and changes nothing', async () => {
  const core = await openTestCore(undefined, { generator: testGenerator().generator })
  const film = await newProject(core)
  const [anna, scene] = [await film.add('image', 'Anna', 'red coat'), await film.add('video', 'Scene', 'push', 'kling3_0')]
  const together = async (...asked: { action: string; input: unknown }[]) =>
    expect(await core.runTogether(AGENT, asked)).toMatchObject({ ok: true })
  // Generating cannot be undone, and so neither can what was sent with it.
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await together({ action: 'rename_node', input: { id: anna, name: 'Joanna' } }, { action: 'generate', input: { id: anna } })
  const before = await core.snapshot()
  expect(await reason(core.undo(USER, film.id))).toBe('Undoing "rename Anna" would damage a later change, so nothing was done.')
  expect(await core.snapshot()).toEqual(before)

  // A Node that a later Link needs.
  const max = await film.add('image', 'Max', 'beard')
  await together({ action: 'link', input: { from: max, to: scene, port: 'start_image' } }, { action: 'generate', input: { id: max } })
  await undo(core, film.id) // his text
  expect(await reason(core.undo(USER, film.id))).toBe('Undoing "add Max" would damage a later change, so nothing was done.')
  expect(await film.links()).toEqual(['Max > start_image of Scene'])
})

it('refuses an undo that would make a loop or fill a Port twice', async () => {
  const core = await openTestCore(undefined, { generator: testGenerator().generator })
  const film = await newProject(core)
  const [a, b, c] = [await film.add('text', 'A', 'a'), await film.add('text', 'B', 'b'), await film.add('image', 'C', 'c')]
  const together = async (...asked: { action: string; input: unknown }[]) =>
    expect(await core.runTogether(AGENT, [...asked, { action: 'generate', input: { id: c } }])).toMatchObject({ ok: true })
  await film.act('link', { from: a, to: b })
  await film.act('unlink', { ids: [(await film.board()).links[0]!.id] })
  await together({ action: 'link', input: { from: b, to: a } })
  expect(await reason(core.undo(USER, film.id))).toBe('Undoing "unlink A from B" would damage a later change, so nothing was done.')

  const other = await newProject(core, 'Other')
  const [x, y, run] = [await other.add('image', 'X', 'x'), await other.add('image', 'Y', 'y'), await other.add('image', 'Run', 'r')]
  const scene = await other.add('video', 'Scene', 'push', 'kling3_0')
  const { id } = await other.act('link', { from: x, to: scene, port: 'start_image' })
  await other.act('unlink', { ids: [id] })
  expect(await core.runTogether(AGENT, [
    { action: 'link', input: { from: y, to: scene, port: 'start_image' } }, { action: 'generate', input: { id: run } },
  ])).toMatchObject({ ok: true })
  expect(await reason(core.undo(USER, other.id))).toBe('Undoing "unlink X from Scene" would damage a later change, so nothing was done.')
})

it('keeps the file of an added picture for redo, and gives its name to no other Result meanwhile', async () => {
  const fake = testGenerator()
  const folder = await newDataFolder()
  let core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('generate', { id: anna })
  const own = await pictureFile('own.png')
  const { id } = await film.act('add_picture', { nodeId: anna, path: own })
  const path = (await core.fileOf(id))!
  await undo(core, film.id)
  expect(await core.fileOf(id)).toBeNull()
  expect(await readFile(path)).toEqual(await readFile(own))
  await redo(core, film.id)
  expect(await core.fileOf(id)).toBe(path)
  await undo(core, film.id)

  // Deleted in Finder while undone. What arrives now must not turn up as the user's picture.
  await unlink(path)
  fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await core.close()
  core = await openTestCore(folder)
  await redo(core, film.id)
  const files = (await film.board(core)).results.map((result) => [result.name, result.file])
  expect(files).toEqual([['own.png', 'Anna.png'], ['Anna', 'Anna 2.png']])
  expect(await core.missingFiles(film.id)).toEqual([id])
})
