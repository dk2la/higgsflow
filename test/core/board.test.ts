import { expect, it } from 'vitest'
import { accepted, newDataFolder, newProject, openTestCore, refused } from './helper'

it('keeps Projects with their Board after opening again', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const film = await newProject(core)
  await film.act('rename_project', { id: film.id, name: 'Rain' })
  const style = await film.add('text', 'Style', 'soft light')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('move_nodes', { nodes: [{ id: anna, x: 340.5, y: -20 }, { id: style, x: 1, y: 2 }] })
  await film.act('rename_node', { id: anna, name: 'Anna B.' })
  await film.act('change_setting', { id: anna, name: 'aspect_ratio', value: '16:9' })
  await film.act('change_variants', { id: anna, variants: 3 })
  await film.act('link', { from: style, to: anna })
  const other = await newProject(core, 'Other')
  const before = await core.snapshot()
  await core.close()

  const again = await openTestCore(folder)
  expect(await again.snapshot()).toEqual(before)
  expect((await again.snapshot()).rows.projects.map((project) => project.name)).toEqual(['Example: rainy city', 'Rain', 'Other'])
  expect((await film.board(again)).nodes).toMatchObject([
    { name: 'Style', kind: 'text', text: 'soft light', modelId: null, x: 1, y: 2 },
    { name: 'Anna B.', kind: 'image', text: 'red coat', settings: { aspect_ratio: '16:9' }, variants: 3, x: 340.5, y: -20 },
  ])
  expect(await film.links(again)).toEqual(['Style > prompt of Anna B.'])
  expect((await other.board(again)).nodes).toEqual([])
})

it('remembers which Project was used last', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  expect((await core.snapshot()).lastProjectId).toBeNull()
  const film = await newProject(core)
  await newProject(core, 'Other')
  await core.useProject(film.id)
  await core.useProject('gone')
  await core.close()
  expect((await (await openTestCore(folder)).snapshot()).lastProjectId).toBe(film.id)
})

it('names a new Node after its kind and gives it the first favourite Model', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  await accepted(core, 'change_model_group', { id: 'images', modelIds: ['kling3_0', 'z_image', 'gpt_image_2_5'] })
  for (const kind of ['text', 'image', 'video', 'audio', '3d'] as const) await film.act('add_node', { projectId: film.id, kind, x: 0, y: 0 })
  expect((await film.board()).nodes.map(({ name, modelId, variants }) => [name, modelId, variants])).toEqual([
    ['Text', null, 1], ['Image', 'z_image', 1], ['Video', 'kling3_0', 1], ['Audio', 'sonilo_music', 1], ['3D', 'image_to_3d', 1],
  ])
})

it('starts with fresh settings when a Model is chosen, and applies the format of its group', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  await film.act('change_setting', { id: scene, name: 'duration', value: 8 })
  await film.act('choose_model', { id: scene, modelId: 'kling3_0', groupId: 'anime' })
  expect(await film.node(scene)).toMatchObject({ modelId: 'kling3_0', settings: { aspect_ratio: '9:16' } })
  await film.act('choose_model', { id: scene, modelId: 'seedance_2_0' })
  expect((await film.node(scene)).settings).toEqual({})
  const music = await film.add('audio', 'Music')
  await film.act('choose_model', { id: music, modelId: 'sonilo_music', groupId: 'anime' }) // has no format
  expect((await film.node(music)).settings).toEqual({})
})

it('goes back to the default of a setting', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  await film.act('change_setting', { id: scene, name: 'duration', value: 8 })
  await film.act('change_setting', { id: scene, name: 'resolution', value: '1080p' })
  await film.act('change_setting', { id: scene, name: 'duration', value: null })
  expect((await film.node(scene)).settings).toEqual({ resolution: '1080p' })
})

it('duplicates a Node with its incoming Links and attached Assets, but not its Results', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [style, rain] = [await film.add('text', 'Style', 'soft'), await film.add('text', 'Rain', 'rain')]
  const anna = await film.add('image', 'Anna', 'red coat')
  const scene = await film.add('video', 'Scene')
  await film.act('link', { from: rain, to: anna })
  await film.act('link', { from: style, to: anna })
  await film.act('link', { from: anna, to: scene })
  await film.act('change_variants', { id: anna, variants: 2 })
  const portrait = await film.picture(anna, 'portrait.png')
  await film.picture(anna, 'pose.png', 'image_references')

  const { id } = await film.act('duplicate_node', { id: anna })
  const [original, copy] = [await film.node(anna), await film.node(id)]
  expect(copy).toMatchObject({ name: 'Anna copy', text: 'red coat', variants: 2, x: 40, y: 40, attached: original.attached })
  expect(copy.attached!.image_references).toHaveLength(1)
  expect(await film.links()).toEqual([
    'Rain > prompt of Anna', 'Style > prompt of Anna', 'Anna > image_references of Scene',
    'Rain > prompt of Anna copy', 'Style > prompt of Anna copy',
  ])
  const { results } = await film.board()
  expect(results.filter((result) => result.nodeId === id)).toEqual([])
  expect(results.filter((result) => result.nodeId === anna).map((result) => result.id)).toEqual([portrait])
})

it('deletes Nodes with their Links, keeps their Assets and moves undecided Results to the Trash', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const style = await film.add('text', 'Style')
  const [anna, max] = [await film.add('image', 'Anna'), await film.add('image', 'Max')]
  const scene = await film.add('video', 'Scene')
  for (const [from, to] of [[style, anna], [style, max], [anna, scene], [max, scene]] as const) await film.act('link', { from, to })
  await film.picture(anna, 'kept.png')
  await film.act('restore_result', { id: await film.picture(anna, 'undecided.png') })
  await film.act('restore_result', { id: await film.picture(max, 'undecided too.png') })
  await film.picture(anna, 'pose.png', 'image_references')

  await film.act('delete_nodes', { ids: [anna, max] })
  expect((await film.board()).nodes.map((node) => node.name)).toEqual(['Style', 'Scene'])
  expect(await film.links()).toEqual([])
  expect(await film.results()).toEqual(['kept.png: kept', 'undecided.png: trashed', 'undecided too.png: trashed', 'pose.png: kept'])
  expect((await core.activity())[0]).toMatchObject({ projectId: film.id, summary: 'delete 2 Nodes' })
})

it('refuses what is not possible with a sentence, and changes nothing', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [project, text, scene] = [film.id, await film.add('text', 'Style'), await film.add('video', 'Scene')]
  const before = await core.snapshot()
  const cases: [string, unknown, string][] = [
    ['add_node', { projectId: 'gone', kind: 'text', x: 0, y: 0 }, 'This Project no longer exists.'],
    ['add_node', { projectId: project, kind: 'sampler', x: 0, y: 0 }, '"kind" must be one of: text, image, video, audio, 3d.'],
    ['add_node', { projectId: project, kind: 'text', x: 0, y: 0, id: 'anna' }, 'An id you choose has to be a UUID.'],
    ['rename_project', { id: 'gone', name: 'x' }, 'This Project no longer exists.'],
    ['write_text', { id: 'gone', text: 'x' }, 'This Node no longer exists.'],
    ['move_nodes', { nodes: [{ id: text, x: 5, y: 5 }, { id: 'gone', x: 0, y: 0 }] }, 'This Node no longer exists.'],
    ['move_nodes', { nodes: [{ id: text, x: Infinity, y: 5 }] }, '"nodes.0.x" must be a number.'],
    ['delete_nodes', { ids: [text, 'gone'] }, 'This Node no longer exists.'],
    ['choose_model', { id: text, modelId: 'kling3_0' }, 'A Text Node has no Model and no settings.'],
    ['choose_model', { id: scene, modelId: 'z_image' }, 'Z Image is for Image Nodes, and "Scene" is a Video Node.'],
    ['choose_model', { id: scene, modelId: 'nothing' }, 'The Model "nothing" is not known. Check its name and your connection.'],
    ['change_setting', { id: scene, name: 'quality', value: 'low' }, 'Seedance 2.0 has no setting called "quality".'],
    ['change_setting', { id: scene, name: 'start_image', value: 'x' }, 'Seedance 2.0 has no setting called "start image".'],
    ['change_setting', { id: scene, name: 'resolution', value: '8k' }, '"resolution" must be one of: 720p, 480p, 1080p, 4k.'],
    ['change_setting', { id: scene, name: 'duration', value: 2.5 }, '"duration" must be a whole number.'],
    ['change_setting', { id: scene, name: 'generate_audio', value: 'yes' }, '"generate audio" must be true or false.'],
    ['change_variants', { id: scene, variants: 5 }, 'A Node can make 1 to 4 variants at once.'],
    ['duplicate_node', { id: 'gone' }, 'This Node no longer exists.'],
  ]
  for (const [action, input, sentence] of cases) expect.soft(await refused(core, action, input), `${action} ${JSON.stringify(input)}`).toBe(sentence)
  expect(await core.snapshot()).toEqual(before)
})

it('records nothing when an Action changes nothing', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const style = await film.add('text', 'Style', 'soft')
  const before = [await core.snapshot(), await core.activity()]
  await film.act('write_text', { id: style, text: 'soft' })
  await film.act('move_nodes', { nodes: [{ id: style, x: 0, y: 0 }] })
  expect([await core.snapshot(), await core.activity()]).toEqual(before)
})
