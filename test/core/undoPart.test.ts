import { expect, it } from 'vitest'
import type { Actor } from '../../src/shared/changes'
import { AGENT, CODEX, newDataFolder, newProject, openTestCore, pictureFile, testGenerator, testPictures, USER, videoFile } from './helper'
import { entryOf, fullProject, look, next, planned, redo, rowsOf, undo, undoPart, undoUntil } from './undoing'

it('undoes one entry although others came later, and leaves those as they are', async () => {
  const folder = await newDataFolder()
  let core = await openTestCore(folder)
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const scene = await entryOf(core, 'add_node', { projectId: film.id, kind: 'video', name: 'Scene', x: 0, y: 0 })
  const text = await entryOf(core, 'write_text', { id: anna, text: 'blue coat' })
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  const max = await film.add('image', 'Max')
  const before = await rowsOf(core)

  expect(await planned(core, { entries: [scene] })).toEqual({ undone: ['add Scene'], stays: {} })
  expect(await rowsOf(core)).toEqual(before) // only looked
  await undoPart(core, { entries: [scene] })
  expect((await undoPart(core, { entries: [text] })).result).toEqual({ nodeIds: [anna] })
  expect((await film.board()).nodes).toMatchObject([{ id: anna, name: 'Hanna', text: 'red coat' }, { id: max, name: 'Max' }])
  // It has entries of its own, and says so of what it undid.
  expect((await core.activityOf(film.id, 10)).map(({ summary, state, actor }) => [summary, state, actor.kind])).toEqual([
    ['take back "change the text of Anna"', 'done', 'user'], ['take back "add Scene"', 'done', 'user'], ['add Max', 'done', 'user'],
    ['rename Anna', 'done', 'user'], ['change the text of Anna', 'replaced', 'agent'], ['add Scene', 'replaced', 'agent'],
    ['change the text of Anna', 'done', 'user'], ['add Anna', 'done', 'user'], ['create Film', 'done', 'user'],
  ])
  await core.close()

  core = await openTestCore(folder)
  expect(await next(core, film.id)).toEqual(['take back "change the text of Anna"', null])
  const after = await rowsOf(core)
  await undo(core, film.id)
  await undo(core, film.id)
  expect(await rowsOf(core)).toEqual(before)
  await redo(core, film.id)
  await redo(core, film.id)
  expect(await rowsOf(core)).toEqual(after)
})

type Full = Awaited<ReturnType<typeof fullProject>>
type Asked = [action: string, input: unknown, actor?: Actor]
const addEva = ({ film }: Full): Asked => ['add_node', { projectId: film.id, kind: 'image', name: 'Eva', x: 0, y: 0 }]

/** What the Agent does first, what is done then, and why the first cannot be undone. The `made` one is what the first created. */
const BUILT_ON: Record<string, { first(full: Full): Asked | Promise<Asked>; later(full: Full, made: string): Asked[] | Promise<Asked[]>; why: string[] }> = {
  'a new name': {
    first: ({ anna }) => ['rename_node', { id: anna, name: 'Hanna' }], later: ({ anna }) => [['rename_node', { id: anna, name: 'Joanna' }]],
    why: ['Later, you renamed "Joanna".'],
  },
  'the same name once more': {
    first: ({ anna }) => ['rename_node', { id: anna, name: 'Hanna' }],
    later: ({ anna }) => [['rename_node', { id: anna, name: 'Eva' }, CODEX], ['rename_node', { id: anna, name: 'Hanna' }]],
    why: ['Later, you renamed "Hanna".'],
  },
  'a Node that others changed': {
    first: addEva, later: (_, eva) => [['write_text', { id: eva, text: 'green coat' }, CODEX], ['move_nodes', { nodes: [{ id: eva, x: 9, y: 9 }] }]],
    why: ['Later, you moved "Eva".', 'Later, Codex changed the text of "Eva".'],
  },
  'a Node with Links': {
    first: addEva, later: ({ text, scene }, eva) => [['link', { from: text, to: eva }, CODEX], ['link', { from: eva, to: scene, port: 'end_image' }]],
    why: ['Later, Codex linked "Style" to "Eva".', 'Later, you linked "Eva" to "Scene".'],
  },
  'a Node with an Asset in a Port': {
    first: addEva, later: ({ portrait }, eva) => [['put_in_port', { nodeId: eva, resultId: portrait }]], why: ['Later, you put "portrait.png" into "Eva".'],
  },
  'a Node that is gone': { first: addEva, later: (_, eva) => [['delete_nodes', { ids: [eva] }]], why: ['Later, you deleted "Eva".'] },
  'a Link whose Node is gone': {
    first: ({ link }) => ['unlink', { ids: [link] }], later: ({ anna }) => [['delete_nodes', { ids: [anna] }]], why: ['Later, you deleted "Anna".'],
  },
  'a Link whose Port is full': {
    first: ({ link }) => ['unlink', { ids: [link] }], later: ({ max, scene }) => [['link', { from: max, to: scene, port: 'start_image' }]],
    why: ['Later, you linked "Max" to "Scene".'],
  },
  'a Link that is there again': {
    first: async ({ film, text }) => ['unlink', { ids: [(await film.board()).links.find(({ from }) => from === text)!.id] }],
    later: ({ text, anna }) => [['link', { from: text, to: anna }]], why: ['Later, you linked "Style" to "Anna".'],
  },
  'a Link that would make a loop': {
    first: async ({ film, text }) => ['unlink', { ids: [(await film.act('link', { from: text, to: await film.add('text', 'Look') })).id] }],
    later: async ({ film, text }) => [['link', { from: (await film.board()).nodes.at(-1)!.id, to: text }]],
    why: ['"Style" now gets something from "Look", so a Link between them would make a loop.'],
  },
  'an Asset whose Port is full': {
    first: ({ scene, portrait }) => ['take_out_of_port', { nodeId: scene, resultId: portrait, port: 'end_image' }],
    later: ({ scene, second }) => [['put_in_port', { nodeId: scene, resultId: second, port: 'end_image' }]], why: ['Later, you put "second.png" into "Scene".'],
  },
  'a setting for another Model': {
    first: ({ anna }) => ['change_setting', { id: anna, name: 'resolution', value: '2k' }],
    later: ({ anna }) => [['choose_model', { id: anna, modelId: 'z_image' }]], why: ['Later, you changed the Model of "Anna".'],
  },
  'a Model that got settings': {
    first: ({ anna }) => ['choose_model', { id: anna, modelId: 'z_image' }],
    later: ({ anna }) => [['change_setting', { id: anna, name: 'aspect_ratio', value: '16:9' }]], why: ['Later, you changed the settings of "Anna".'],
  },
  'a Model whose Port is in use': {
    first: ({ scene }) => ['choose_model', { id: scene, modelId: 'seedance_2_0' }],
    later: ({ max, scene }) => [['link', { from: max, to: scene, port: 'image_references' }]],
    why: ['Later, you linked "Max" to "Scene", and the Model it had before has no "image references" input.'],
  },
  'an Asset that is in a Port': {
    first: async ({ film, portrait }) => { await film.act('restore_result', { id: portrait }); return ['keep_result', { id: portrait }] },
    later: ({ portrait, max }) => [['put_in_port', { nodeId: max, resultId: portrait }]], why: ['Later, you put "portrait.png" into "Max".'],
  },
  'what became of a Result': {
    first: ({ portrait }) => ['trash_result', { id: portrait }], later: ({ portrait }) => [['keep_result', { id: portrait }]], why: ['Later, you kept "portrait.png".'],
  },
  'a picture in a Port': {
    first: async ({ anna }) => ['add_file', { nodeId: anna, path: await pictureFile('own.png') }],
    later: ({ max }, own) => [['put_in_port', { nodeId: max, resultId: own }]], why: ['Later, you put "own.png" into "Max".'],
  },
  'a video with a saved frame': {
    first: async ({ film }) => ['add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('rain.mp4') }],
    later: (_, video) => [['save_frame', { resultId: video, moment: 2 }]], why: ['"rain frame" was made from "rain.mp4".'],
  },
}

it('names what was built on an entry, by the titles of the Nodes, and then changes nothing', async () => {
  const core = await openTestCore(undefined, { pictures: testPictures().pictures })
  const full = await fullProject(core)
  const [start] = await core.activity(1)
  for (const [name, { first, later, why }] of Object.entries(BUILT_ON)) {
    const [action, input] = await first(full)
    const outcome = await core.run(AGENT, action, input)
    if (!outcome.ok) throw new Error(`${name}: ${outcome.reason}`)
    for (const [next, given, actor = USER] of await later(full, (outcome.result as { id: string } | undefined)?.id ?? '')) await entryOf(core, next, given, actor)
    const before = await rowsOf(core)
    const part = { entries: [outcome.entry!] }
    const { undone, stays, seen } = await look(core, part)
    expect([undone, stays.map((each) => each.why)], name).toEqual([[], [why]])
    expect(await core.undoPart(USER, part, seen), name).toEqual({ ok: false, reason: 'Nothing of this can be undone.' })
    expect(await rowsOf(core), name).toEqual(before)
    await undoUntil(core, full.film.id, start!.id)
  }
})

it('never removes a generated Result, or a Node with one, or one that waits for one', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()]
  const add = (id: string, name: string) => entryOf(core, 'add_node', { id, projectId: film.id, kind: 'image', name, x: 0, y: 0 })
  const [anna, eva] = [await add(a, 'Anna'), await add(b, 'Eva')]
  const portrait = await entryOf(core, 'add_file', { nodeId: b, path: await pictureFile('portrait.png') })
  const text = await entryOf(core, 'write_text', { id: a, text: 'red coat' })
  await film.act('link', { from: b, to: a })
  await film.act('change_variants', { id: a, variants: 2 })
  await film.generate(a)
  await film.act('unlink', { ids: [(await film.board()).links[0]!.id] })
  const why = async (...entries: number[]) => Object.values((await planned(core, { entries })).stays)
  expect(await why(anna)).toEqual([['Something is being generated on "Anna".', 'Later, you changed the variants of "Anna".', 'Later, Claude Code changed the text of "Anna".']])
  await film.act('change_variants', { id: a, variants: 1 })
  await fake.finish('Anna')
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['portrait.png: kept', 'Anna: new', 'Anna: new'])
  await film.act('trash_result', { id: (await film.board()).results.at(-1)!.id })
  // The picture was used for them.
  expect(await why(portrait)).toEqual([['"Anna" was made from "portrait.png".']])

  const results = async () => (await rowsOf(core)).results.filter(({ origin }) => origin === 'generated')
  const before = await results()
  // What was generated stays when the text it was made from goes back.
  expect(await planned(core, { entries: [anna, eva, text] })).toEqual({
    undone: ['change the text of Anna'],
    stays: { 'add Anna': ['"Anna" has 2 generated Results, and those are never removed.', 'Later, you changed the variants of "Anna".'], 'add Eva': ['Later, Claude Code added "portrait.png" to "Eva".'] },
  })
  await undoPart(core, { entries: [anna, eva, text] })
  expect(await results()).toEqual(before)
  const activity = await core.activityOf(film.id, 20)
  const of = (action: string) => activity.find(({ actions }) => actions[0] === action)!.id
  expect(await why(of('generate'))).toEqual([['Its Credits are spent, and what was generated stays.']])
  expect(await why(of('create_project'))).toEqual([['A Project is not removed by undo. Delete it instead.']])
  expect(await core.partToUndo(USER, { entries: [of('receive_result')] })).toEqual({ ok: false, reason: 'Generated Results are never removed.' })
})

it('undoes everything one Agent did from an entry on, and leaves alone what the user and other Agents did', async () => {
  const core = await openTestCore()
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const by = (actor: Actor) => async (action: string, input: unknown) => {
    const outcome = await core.run(actor, action, input)
    if (!outcome.ok) throw new Error(outcome.reason)
    return { entry: outcome.entry!, id: (outcome.result as { id: string } | undefined)?.id ?? '' }
  }
  const [claude, codex, user] = [by(AGENT), by(CODEX), by(USER)]
  const node = (name: string, projectId = film.id) => ({ projectId, kind: 'image', name, x: 0, y: 0 })
  const anna = await claude('add_node', node('Anna'))
  const start = await claude('add_node', node('Max'))
  await claude('add_node', node('Elsewhere', other.id))
  const eva = await codex('add_node', node('Eva'))
  const style = await user('add_node', { ...node('Style'), kind: 'text' })
  const link = await claude('link', { from: style.id, to: eva.id })
  await claude('write_text', { id: anna.id, text: 'red coat' })
  await claude('rename_node', { id: eva.id, name: 'Eve' })
  await user('change_variants', { id: anna.id, variants: 3 })
  await claude('rename_node', { id: anna.id, name: 'Hanna' })
  await codex('rename_node', { id: anna.id, name: 'Joanna' })
  await claude('add_node', node('Extra'))
  await user('rename_node', { id: start.id, name: 'Tom' })
  await undo(core, film.id) // so this one is not in the way

  expect(await planned(core, { from: start.entry })).toEqual({
    undone: ['add Extra', 'rename Eva', 'change the text of Anna', 'link Style to Eva', 'add Max'],
    stays: { 'rename Anna': ['Later, Codex renamed "Joanna".'] },
  })
  const { entry } = await undoPart(core, { from: start.entry })
  const { nodes, links } = await film.board()
  expect(nodes).toMatchObject([{ name: 'Joanna', text: '', variants: 3 }, { name: 'Eva' }, { name: 'Style' }])
  expect(links).toEqual([])
  expect((await other.board()).nodes).toHaveLength(1)
  expect((await core.activityOf(film.id, 1))[0]).toMatchObject({ id: entry, summary: 'take back 5 changes by Claude Code', actor: USER })
  // There is nothing more of it, except for what cannot be undone.
  expect(await planned(core, { from: start.entry })).toEqual({ undone: [], stays: { 'rename Anna': ['Later, Codex renamed "Joanna".'] } })
  expect(await core.partToUndo(USER, { from: link.entry })).toMatchObject({ ok: true })
  expect(await core.partToUndo(USER, { entries: [link.entry] })).toEqual({ ok: false, reason: '"link Style to Eva" is undone already.' })
  expect(await core.partToUndo(USER, { entries: [anna.entry, 99_999] })).toEqual({ ok: false, reason: 'This is not in the Activity any more.' })
})
