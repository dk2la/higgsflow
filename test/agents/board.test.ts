import { rm } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { ENOUGH, GLB, openTestCore, pictureFile, testGenerator, testPictures, videoFile } from '../core/helper'
import { sharedCore, startIn } from './helper'

const { generator, answers, finish, fail } = testGenerator()
const shared = sharedCore({ generator })
const start = (name: string) => startIn(shared(), name)

it('gives a Board with its Nodes, Links, Ports, Results, Assets and what is wrong', async () => {
  const { film, agent } = await start('Film')
  const style = await film.add('text', 'Style', 'rain, neon')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  await film.act('change_setting', { id: scene, name: 'duration', value: 5 })
  const portrait = await film.picture(anna, 'portrait.png')
  const last = await film.picture(anna, 'last.png')
  await film.act('trash_result', { id: last })
  await film.act('put_in_port', { nodeId: scene, resultId: portrait, port: 'end_image' })
  await film.generate(anna)
  await finish('Anna')
  await vi.waitFor(async () => expect(await film.results()).toHaveLength(3))
  const toAnna = (await film.act('link', { from: style, to: anna })).id
  const toScene = (await film.act('link', { from: anna, to: scene, port: 'start_image' })).id
  const made = (await film.board()).results.at(-1)!.id

  const board = await agent.read('read_board')
  expect(board).toEqual({
    project: { id: film.id, name: 'Film', open: true },
    nodes: [
      { id: style, name: 'Style', kind: 'text', x: 0, y: 0, text: 'rain, neon', ports: { text: 'text, several texts' } },
      {
        id: anna, name: 'Anna', kind: 'image', x: 0, y: 0, text: 'red coat', model: { id: 'gpt_image_2_5', name: 'GPT Image 2.5' }, variants: 1,
        ports: { prompt: 'prompt, several texts', image_references: 'image references, several images' },
        results: [{ id: made, name: 'Anna', status: 'new' }, { id: portrait, name: 'portrait.png', status: 'kept' }], trashed: 1,
        outdated: true,
      },
      {
        id: scene, name: 'Scene', kind: 'video', x: 0, y: 0, model: { id: 'kling3_0', name: 'Kling v3.0' }, variants: 1, changedSettings: { duration: 5 },
        ports: { prompt: 'prompt, several texts', start_image: 'first frame, one image', end_image: 'last frame, one image' },
        putInPorts: [{ port: 'end_image', id: portrait, name: 'portrait.png' }],
        problems: ['Write a prompt or link a text.'],
      },
    ],
    links: [
      { id: toAnna, from: { id: style, name: 'Style' }, to: { id: anna, name: 'Anna' }, port: 'prompt' },
      { id: toScene, from: { id: anna, name: 'Anna' }, to: { id: scene, name: 'Scene' }, port: 'start_image' },
    ],
  })
  expect(await agent.read('read_board', { projectId: film.id })).toEqual(board)
})

it('says how a Node stands: generating, not all arrived, and what it needs', async () => {
  const { core, film, agent } = await start('States')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const scene = await film.add('video', 'Scene', 'slow push', 'kling3_0')
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  const nodes = async () => (await agent.read<{ nodes: Record<string, unknown>[] }>('read_board')).nodes
  expect((await nodes())[0]).toMatchObject({ name: 'Anna', generating: 2 })
  expect((await nodes())[1]).toMatchObject({ name: 'Scene', problems: ['Keep a result in "Anna" first.'] })

  // One that will not come is not awaited any more.
  await fail('Anna')
  await vi.waitFor(async () => expect((await nodes())[0]).toMatchObject({ generating: 1 }))
  await finish('Anna')
  await vi.waitFor(async () => expect((await nodes())[0]).toMatchObject({ lastRun: '1 of 2 results did not arrive. You can generate again.' }))
  expect((await nodes())[0]).not.toHaveProperty('generating')

  const portrait = await film.picture(anna, 'portrait.png')
  expect((await nodes())[1]).not.toHaveProperty('problems')
  await rm((await core.fileOf(portrait))!)
  const [first, second] = await nodes()
  expect(first!.results).toContainEqual({ id: portrait, name: 'portrait.png', status: 'kept', fileMissing: true })
  // The sentence with which Generate is refused.
  const refusal = await core.run({ kind: 'user' }, 'generate', { id: scene, credits: ENOUGH })
  expect(second!.problems).toEqual([(refusal as { reason: string }).reason])
})

it('says of a Result of several files what it is, and names each missing one, as Generate does', async () => {
  const rig = { id: 'rig', name: 'Rig', kind: '3d' as const, params: [{ name: 'model_url', type: 'string', default: null, required: true }], rules: [] }
  const { core, film, agent } = await startIn(await openTestCore(undefined, { generator, models: { list: async () => [rig], get: async () => rig } }), 'Robots')
  await core.refreshModels()
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  await film.generate(robot)
  await finish('Robot', ['scene.gltf', 'scene.bin', 'wood.png'].map((name) => ({ name, src: 'data:,made' })))
  await vi.waitFor(async () => expect(await film.results()).toHaveLength(1))
  const { id } = (await film.board()).results[0]!
  await film.act('keep_result', { id })
  const rigged = await film.add('3d', 'Rigged', '', 'rig')
  await film.act('put_in_port', { nodeId: rigged, resultId: id, port: 'model_url' })
  const results = async () => (await agent.read<{ results: unknown[] }>('read_node', { id: robot })).results
  expect(await results()).toEqual([expect.not.objectContaining({ fileMissing: true })])
  expect(await agent.read('wait_for_run', { id: (await core.snapshot()).rows.runs[0]!.id })).toMatchObject({ state: 'done', results: [{ id, name: 'Robot' }] })
  expect(await agent.refused('look_at_result', { id })).toBe('This Result is a 3D model, and HiggsFlow can show Agents only pictures so far.')

  for (const name of ['scene.bin', 'wood.png']) await rm((await core.fileOf(id, name))!)
  expect(await results()).toEqual([expect.objectContaining({ id, fileMissing: true })])
  const { problems } = await agent.read<{ problems: string[] }>('read_node', { id: rigged })
  expect(problems).toEqual(['Robot/scene.bin', 'Robot/wood.png'].map((file) => expect.stringContaining(`The file "${file}" is missing`)))
  expect(await core.run({ kind: 'user' }, 'generate', { id: rigged, credits: ENOUGH })).toMatchObject({ ok: false, reasons: problems })
})

it('gives everything about one Node', async () => {
  const { film, agent } = await start('One')
  const world = await film.add('text', 'World', 'rain')
  const style = await film.add('text', 'Style', 'neon')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  await film.act('link', { from: world, to: style })
  const [fromStyle, toScene] = [await film.act('link', { from: style, to: anna }), await film.act('link', { from: anna, to: scene, port: 'start_image' })]
  await film.act('change_setting', { id: anna, name: 'resolution', value: '2k' })
  const [face, coat] = [await film.picture(anna, 'face.png'), await film.picture(anna, 'coat.png', 'image_references')]

  const read = await agent.read<{ results: { madeAt: string }[] }>('read_node', { id: anna })
  const { madeAt } = read.results[0]!
  expect(Date.parse(madeAt)).toBeGreaterThan(0)
  expect(read).toEqual({
    project: { id: film.id, name: 'One', open: true },
    id: anna, name: 'Anna', kind: 'image', x: 0, y: 0, model: { id: 'gpt_image_2_5', name: 'GPT Image 2.5' }, variants: 1,
    ports: { prompt: 'prompt, several texts', image_references: 'image references, several images' },
    text: 'red coat',
    passedDown: [{ from: { id: style, name: 'Style' }, text: 'rain\n\nneon' }],
    settings: { aspect_ratio: '1:1', resolution: '2k', quality: 'low' }, changedSettings: { resolution: '2k' },
    assetsInPorts: [{ port: 'image_references', id: coat, name: 'coat.png' }], putInPorts: [{ port: 'image_references', id: coat, name: 'coat.png' }],
    linksIn: [{ id: fromStyle.id, from: { id: style, name: 'Style' }, port: 'prompt' }],
    linksOut: [{ id: toScene.id, to: { id: scene, name: 'Scene' }, port: 'start_image' }],
    results: [{ id: face, name: 'face.png', status: 'kept', madeAt, origin: 'a file of the user' }],
  })
})

it('saves a frame of a video, puts it to use, and says later which video it is from, and the same for a view of a 3D model', async () => {
  const { asked, pictures } = testPictures()
  const { film, agent } = await startIn(await openTestCore(undefined, { pictures }), 'Frames')
  const take = await film.act('add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('rain.mp4') })
  const next = await film.add('video', 'Next', 'she goes on', 'kling3_0')
  const { result: last } = await agent.read<{ result: { id: string; moment: number } }>('save_frame', { resultId: take.id })
  expect([last.moment, asked]).toEqual([5.96, [{ resultId: take.id, moments: [Infinity] }]])
  await agent.read('put_in_port', { nodeId: next, resultId: last.id, port: 'start_image' })
  const { result: { nodeId } } = await agent.read<{ result: { nodeId: string } }>('put_result_on_board', { id: last.id, x: 0, y: 0 })
  expect(await agent.read('read_node', { id: next })).toMatchObject({ assetsInPorts: [{ port: 'start_image', id: last.id, name: 'rain frame' }] })
  expect(await agent.read('read_node', { id: nodeId })).toMatchObject({
    results: [{ name: 'rain frame', origin: 'a frame of a video', video: { id: take.id, name: 'rain.mp4' }, moment: 5.96 }],
  })
  expect(await agent.refused('save_frame', { resultId: last.id })).toBe('"rain frame" is not a video.')

  const dragon = await film.act('add_file', { nodeId: await film.add('3d', 'Dragon'), path: await pictureFile('dragon.glb', GLB) })
  const { result: side } = await agent.read<{ result: { id: string } }>('save_view', { resultId: dragon.id, view: { turn: 90 } })
  const { result: shown } = await agent.read<{ result: { nodeId: string } }>('put_result_on_board', { id: side.id, x: 0, y: 0 })
  expect(await agent.read('read_node', { id: shown.nodeId })).toMatchObject({
    results: [{ name: 'dragon view', origin: 'a view of a 3D model', model3d: { id: dragon.id, name: 'dragon.glb' }, view: { turn: 90, tilt: 15 } }],
  })
})

it('says what a Result took, and that a placeholder took nothing', async () => {
  const resultsOf = async ({ film, agent }: Awaited<ReturnType<typeof start>>, fake: Pick<ReturnType<typeof testGenerator>, 'finish'>) => {
    const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
    await film.generate(anna)
    await fake.finish('Anna')
    await vi.waitFor(async () => expect(await film.results()).toHaveLength(1))
    return (await agent.read<{ results: Record<string, unknown>[] }>('read_node', { id: anna })).results
  }
  answers.price = async () => ({ credits: 0.15 })
  const [real] = await resultsOf(await start('Real'), { finish })
  expect(real).toMatchObject({ name: 'Anna', model: 'GPT Image 2.5', credits: 0.15 })
  expect(real).not.toHaveProperty('practice')

  const fake = testGenerator()
  const [placeholder] = await resultsOf(await startIn(await openTestCore(undefined, { generator: { ...fake.generator, practice: true } }), 'Practice'), fake)
  expect(placeholder).toMatchObject({ name: 'Anna', model: 'GPT Image 2.5', practice: true })
  expect(placeholder).not.toHaveProperty('credits')
})

it('refuses what is not there, in a sentence', async () => {
  const { agent } = await start('Refusals')
  expect(await agent.refused('read_board', { projectId: 'gone' })).toBe('This Project no longer exists.')
  expect(await agent.refused('read_node', { id: 'gone' })).toBe('This Node no longer exists.')
  expect(await agent.refused('read_node')).toBe('"id" is missing.')
  expect(await agent.refused('read_board', { form: 'tiny' })).toBe('"form" must be one of: full, short.')
  expect(await agent.refused('read_board', { from: -1 })).toBe('There is nothing before 0.')
  expect(await agent.refused('erase_everything')).toBe('There is no tool called "erase_everything".')
})
