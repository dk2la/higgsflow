import { expect, it } from 'vitest'
import type { Actor } from '../../src/shared/changes'
import { forEveryAction } from './everyAction'
import { accepted, AGENT, ENOUGH, newDataFolder, newProject, NOON, openTestCore, USER } from './helper'
import { CODEX, entryOf, inDatabase, look, next, planned, redo, rowsOf, undo, undoPart } from './undoing'

/** Undoing a part, mixed with undo, redo, and with what happens meanwhile. */

it('undoes nothing when something else would be undone than what the user saw, and shows them that', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const text = await entryOf(core, 'write_text', { id: anna, text: 'blue' })
  const name = await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' })
  const part = { entries: [text, name] }
  const first = await look(core, part)
  // Something else about the Node makes no difference.
  await film.act('move_nodes', { nodes: [{ id: anna, x: 5, y: 5 }] })
  expect((await look(core, part)).seen).toBe(first.seen)

  /** Confirms what was seen before this was done. */
  const confirmAfter = async (action: string, input: unknown, actor: Actor) => {
    const { seen } = await look(core, part)
    await entryOf(core, action, input, actor)
    const before = await rowsOf(core)
    const outcome = await core.undoPart(USER, part, seen)
    expect(await rowsOf(core)).toEqual(before)
    const now = await look(core, part)
    expect(outcome).toEqual({ ok: false, reason: 'Something changed meanwhile, so nothing was undone. This is what would happen now.', part: now })
    expect(now.seen).not.toBe(seen)
    return now
  }
  expect((await confirmAfter('rename_node', { id: anna, name: 'Eva' }, USER)).stays).toMatchObject([{ summary: 'rename Anna', why: ['Later, you renamed "Eva".'] }])
  await undo(core, film.id)
  const { seen } = await look(core, part)
  await undo(core, film.id)
  await undo(core, film.id)
  expect(await core.undoPart(USER, part, seen)).toMatchObject({ ok: false, part: { undone: [{ id: text }], stays: [] } })
  expect(await core.undoPart(USER, part, (await look(core, part)).seen)).toMatchObject({ ok: true })
  expect(await film.node(anna)).toMatchObject({ name: 'Anna', text: 'red coat' })
})

it('sees that an entry has grown since the user looked', async () => {
  let now = NOON
  const core = await openTestCore(undefined, { now: () => now })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  now += 3_600_000
  const text = await entryOf(core, 'write_text', { id: anna, text: 'blue' })
  const { seen } = await look(core, { entries: [text] })
  expect(await entryOf(core, 'write_text', { id: anna, text: 'blue coat, rain' })).toBe(text)
  expect(await core.undoPart(USER, { entries: [text] }, seen)).toMatchObject({ ok: false, part: { undone: [{ id: text }] } })
  expect((await film.node(anna)).text).toBe('blue coat, rain')
})

/** Every entry of a Project, newest first, as "state: summary". */
const activity = async (core: Parameters<typeof rowsOf>[0], projectId: string | null) =>
  (await core.activityOf(projectId, 50)).map(({ state, summary }) => `${state}: ${summary}`)

it('goes through a part like any other step, and undoes nothing twice', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const states = [await rowsOf(core)]
  const text = await entryOf(core, 'write_text', { id: anna, text: 'red' })
  states.push(await rowsOf(core))
  const name = await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' })
  states.push(await rowsOf(core))
  await undoPart(core, { entries: [text] })
  states.push(await rowsOf(core))
  await film.act('change_variants', { id: anna, variants: 2 })
  states.push(await rowsOf(core))
  expect((await film.board()).nodes).toMatchObject([{ name: 'Hanna', text: '', variants: 2 }])

  /** Every step back gives what was there before that, and every step forward what was there after it. */
  const walk = async () => {
    for (const state of states.slice(0, -1).toReversed()) { await undo(core, film.id); expect(await rowsOf(core)).toEqual(state) }
    for (const state of states.slice(1)) { await redo(core, film.id); expect(await rowsOf(core)).toEqual(state) }
  }
  await walk()
  await walk()
  expect((await activity(core, film.id)).slice(0, 4)).toEqual(['done: change the variants of Hanna', 'done: take back "change the text of Anna"', 'done: rename Anna', 'replaced: change the text of Anna'])
  // Who did what is told with the entry.
  const [entry] = (await core.activityOf(film.id, 50)).filter(({ id }) => id === text)
  expect(entry!.turns.map(({ what, actor }) => [what, actor.kind])).toEqual([
    // Both walks went back over the part and then over the entry itself, and forward again.
    'undone', ...['redone', 'undone', 'redone', 'undone'], ...['redone', 'undone', 'redone', 'undone'],
  ].map((what) => [what, 'user']))

  // What was undone by a part is undone, whoever asks and however.
  const refused = { ok: false, reason: '"change the text of Anna" is undone already.' }
  expect(await core.partToUndo(USER, { entries: [text] })).toEqual(refused)
  expect(await core.undoPart(USER, { entries: [text] }, '')).toEqual(refused)
  expect(await core.undoStep(AGENT, text)).toMatchObject({ ok: false, reason: `Step ${text} is undone already.` })
  expect(await core.redoStep(AGENT, text)).toMatchObject({ ok: false, reason: `Step ${text} can no longer be redone.` })
  expect(await planned(core, { entries: [text, name] })).toEqual({ undone: ['rename Anna'], stays: {} })
})

it('takes a part of what is undone already for undone, and ends what could be redone', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const eva = await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 })
  const anna = await film.add('image', 'Anna')
  const text = await entryOf(core, 'write_text', { id: anna, text: 'red' })
  await undo(core, film.id)
  expect(await core.partToUndo(USER, { entries: [text] })).toEqual({ ok: false, reason: '"change the text of Anna" is undone already.' })
  expect(await next(core, film.id)).toEqual(['add Anna', 'change the text of Anna'])
  await undoPart(core, { entries: [eva, text] })
  expect(await next(core, film.id)).toEqual(['take back "add Eva"', null])
  await undo(core, film.id)
  expect((await film.board()).nodes).toMatchObject([{ name: 'Eva' }, { name: 'Anna', text: '' }])
  // As after any other undo, there is only that to redo.
  expect(await next(core, film.id)).toEqual(['add Anna', 'take back "add Eva"'])
  await undo(core, film.id)
  await undo(core, film.id)
  expect((await film.board()).nodes).toEqual([])
  await redo(core, film.id)
  await redo(core, film.id)
  await redo(core, film.id)
  expect((await film.board()).nodes).toMatchObject([{ name: 'Anna' }])
  expect(await activity(core, film.id)).toEqual(['done: take back "add Eva"', 'replaced: change the text of Anna', 'done: add Anna', 'replaced: add Eva', 'done: create Film'])
})

it('undoes the undoing of a part in the same way, and one part after the other', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const hanna = await entryOf(core, 'rename_node', { id: anna, name: 'Hanna' })
  const joanna = await entryOf(core, 'rename_node', { id: anna, name: 'Joanna' }, CODEX)
  const nameNow = async () => (await film.node(anna)).name
  expect(await planned(core, { entries: [hanna] })).toEqual({ undone: [], stays: { 'rename Anna': ['Later, Codex renamed "Joanna".'] } })
  const first = (await undoPart(core, { entries: [joanna] })).entry!
  // Nothing remains that would be in the way of the older one.
  const second = (await undoPart(core, { entries: [hanna] })).entry!
  expect(await nameNow()).toBe('Anna')
  await film.act('move_nodes', { nodes: [{ id: anna, x: 1, y: 1 }] })
  expect(await planned(core, { entries: [first] })).toEqual({ undone: [], stays: { 'take back "rename Hanna"': ['Later, you renamed "Anna".'] } })

  await undoPart(core, { entries: [second] })
  expect(await nameNow()).toBe('Hanna')
  await undoPart(core, { entries: [first] })
  expect(await nameNow()).toBe('Joanna')
  expect((await activity(core, film.id)).slice(0, 7)).toEqual([
    'done: bring back "rename Hanna"', 'done: bring back "rename Anna"', 'done: move Anna', 'replaced: take back "rename Anna"',
    'replaced: take back "rename Hanna"', 'done: rename Hanna', 'done: rename Anna',
  ])
  const names: string[] = []
  for (let step = 0; step < 7; step++) { await undo(core, film.id); names.push(await nameNow()) }
  expect(names).toEqual(['Hanna', 'Anna', 'Anna', 'Hanna', 'Joanna', 'Hanna', 'Anna'])
  for (let step = 0; step < 7; step++) await redo(core, film.id)
  expect(await nameNow()).toBe('Joanna')
})

it('takes a Node away again and leaves the Results alone that were not decided about before', async () => {
  const { fake, options } = forEveryAction()
  const core = await openTestCore(undefined, options)
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  await film.act('change_variants', { id: anna, variants: 1 })
  const [early, late] = [await film.picture(anna, 'early.png'), await film.picture(anna, 'late.png')]
  const deleted = await entryOf(core, 'delete_nodes', { ids: [anna] })
  await film.act('restore_result', { id: early })
  const before = await rowsOf(core)
  await undoPart(core, { entries: [deleted] })
  await film.act('restore_result', { id: late })
  await undo(core, film.id)
  await film.act('generate', { id: anna, credits: ENOUGH })
  await expect.poll(async () => (await rowsOf(core)).jobs.every(({ state }) => state === 'accepted')).toBe(true)
  await fake.finish('Anna')
  await expect.poll(async () => (await rowsOf(core)).runs.every(({ state }) => state === 'done')).toBe(true)
  const status = async () => (await film.board()).results.map(({ status }) => status)
  expect(await status()).toEqual(['new', 'kept', 'new'])

  // The one that arrived since goes to the Trash with its Node, as always.
  await undo(core, film.id)
  expect(await status()).toEqual(['new', 'kept', 'trashed'])
  expect((await rowsOf(core)).results).toEqual(expect.arrayContaining(before.results))
  await undo(core, film.id)
  expect(await status()).toEqual(['kept', 'kept', 'trashed'])
})

it('takes single settings back, changes to Model groups, and names of Projects', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  const duration = await entryOf(core, 'change_setting', { id: scene, name: 'duration', value: 8 })
  await film.act('change_setting', { id: scene, name: 'aspect_ratio', value: '9:16' })
  await undoPart(core, { entries: [duration] })
  expect((await film.node(scene)).settings).toEqual({ aspect_ratio: '9:16' })
  await undo(core, film.id)
  expect((await film.node(scene)).settings).toEqual({ duration: 8, aspect_ratio: '9:16' })

  const named = await entryOf(core, 'rename_project', { id: film.id, name: 'Short film' })
  await film.act('rename_node', { id: scene, name: 'Opening' })
  await undoPart(core, { entries: [named] })
  expect((await rowsOf(core)).projects.find(({ id }) => id === film.id)!.name).toBe('Film')

  const format = await entryOf(core, 'change_model_group', { id: 'videos', aspectRatio: '1:1' })
  const deleted = await entryOf(core, 'delete_model_group', { id: 'anime' })
  await accepted(core, 'change_model_group', { id: 'videos', name: 'Clips' })
  const before = (await rowsOf(core)).modelGroups
  expect(await planned(core, { entries: [duration, format] }).catch((error: Error) => error.message)).toBe('Only changes of one Project can be undone together, or only those to Model groups.')
  await undoPart(core, { from: format })
  const groups = (await rowsOf(core)).modelGroups
  expect(groups.find(({ id }) => id === 'videos')).toMatchObject({ name: 'Clips', aspectRatio: null })
  expect(groups.some(({ id }) => id === 'anime')).toBe(true)
  expect((await activity(core, null))[0]).toBe('done: take back 2 changes by Claude Code')
  await undo(core, null)
  expect((await rowsOf(core)).modelGroups).toEqual(before)
  await accepted(core, 'change_model_group', { id: 'videos', aspectRatio: '4:3' })
  expect(await planned(core, { entries: [format, deleted] })).toEqual({ undone: ['delete Anime image gens'], stays: { 'change Video gens': ['Later, you changed the format of "Clips".'] } })
})

it('does not make a text too long, and leaves the shorter one', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [one, two] = [await film.add('text', 'One', 'x'.repeat(200_000)), await film.add('text', 'Two', 'y'.repeat(100_000))]
  const anna = await film.add('image', 'Anna')
  await film.act('link', { from: one, to: anna })
  const short = await entryOf(core, 'write_text', { id: one, text: 'short' })
  await film.act('link', { from: two, to: anna })
  expect(await planned(core, { entries: [short] })).toEqual({
    undone: [], stays: { 'change the text of One': ['The full text of "Anna", with what is passed down to it, would be too long.'] },
  })
})

it('is only for the user', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await entryOf(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Anna', x: 0, y: 0 })
  const { seen } = await look(core, { entries: [anna] })
  const refused = { ok: false, reason: 'Only the user can do this. Ask them to do it in HiggsFlow.' }
  expect(await core.partToUndo(AGENT, { entries: [anna] })).toEqual(refused)
  expect(await core.undoPart(AGENT, { entries: [anna] }, seen)).toEqual(refused)
  expect((await film.board()).nodes).toHaveLength(1)
})

it('stays quick when thousands of changes were made since', async () => {
  const folder = await newDataFolder()
  const first = await openTestCore(folder)
  const film = await newProject(first)
  const ids = Array.from({ length: 200 }, () => crypto.randomUUID())
  const added = await first.runTogether(AGENT, ids.map((id, index) => ({ action: 'add_node', input: { id, projectId: film.id, kind: 'text', name: `Text ${index}`, x: 0, y: index } })))
  if (!added.ok) throw new Error(added.reason)
  const nodes = new Map((await rowsOf(first)).nodes.map((node) => [node.id, node]))
  await first.close()
  // The Agent moves every Node twenty times, and the user the first ten of them once more, half way through.
  const entries = Array.from({ length: 4000 }, (_, index) => {
    const isUser = index >= 2000 && index < 2010
    const before = nodes.get(ids[index % 200]!)!
    const after = { ...before, x: index + 1 }
    nodes.set(before.id, after)
    return { actor: isUser ? USER : AGENT, actions: ['move_nodes'], summary: `move ${before.name}`, changes: [{ table: 'nodes', id: before.id, before, after }] }
  })
  await inDatabase(folder, `
    INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable)
      SELECT '${film.id}', now(), value->'actor', value->'actions', value->>'summary', value->'changes', true FROM jsonb_array_elements('${JSON.stringify(entries)}') WITH ORDINALITY ORDER BY ordinality;
    UPDATE nodes SET x = each.x FROM jsonb_to_recordset('${JSON.stringify([...nodes.values()])}') AS each(id text, x double precision) WHERE nodes.id = each.id;
  `)

  const core = await openTestCore(folder)
  const before = await rowsOf(core)
  const start = performance.now()
  const part = { from: added.entry! }
  const { undone, stays, seen } = await look(core, part)
  // Of the first ten Nodes only the moves after the user's can go back, and then the Nodes have to stay.
  expect([undone.length, stays.length]).toEqual([3990 - 10 * 10, 1 + 10 * 10])
  expect(await core.undoPart(USER, part, seen)).toMatchObject({ ok: true })
  expect((await film.board(core)).nodes.map(({ x }) => x)).toEqual(ids.map((_, index) => (index < 10 ? 2001 + index : 0)))
  await undo(core, film.id)
  const took = performance.now() - start
  expect(await rowsOf(core)).toEqual(before)
  await redo(core, film.id)
  // Usually less than a second. Looking at each entry against each other one, or at each in the database, takes minutes.
  expect(took).toBeLessThan(20_000)
})
