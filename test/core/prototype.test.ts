import { readFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import type { Core } from '../../src/core'
import { boardOf } from '../../src/shared/boardOf'
import { accepted, newDataFolder, newProject, openTestCore } from './helper'
import { prototypeFilm, prototypeNode, prototypeState, stored } from './prototypeData'

const names = async (core: Core) => (await core.snapshot()).rows.projects.map((project) => project.name)
const groups = async (core: Core) => (await core.snapshot()).rows.modelGroups.map((group) => group.name)
const DEFAULT_GROUPS = ['Image gens', 'Anime image gens', 'Video gens', 'Music and voice', '3D']
const boardNamed = async (core: Core, name: string) => {
  const { rows } = await core.snapshot()
  return boardOf(rows, rows.projects.find((project) => project.name === name)!.id)
}
/** The storage of somebody who made a Project and looks at it. */
const withFilm = () => {
  const state = prototypeState()
  const film = prototypeFilm()
  return { ...state, projects: [...state.projects, film], projectId: film.id }
}

it('brings a Project with its Board, texts, settings, attached Assets, Results and Trash', async () => {
  const core = await openTestCore()
  expect(await core.importPrototype(stored(withFilm()))).toBeNull()
  expect(await names(core)).toEqual(['Example: rainy city', 'Harbour'])

  const { nodes, links, results } = await boardNamed(core, 'Harbour')
  expect(nodes).toMatchObject([
    { kind: 'text', name: 'Mood', text: 'Fog over the water', x: 0, y: 0 },
    { kind: 'image', name: 'Boat', text: 'An old boat', modelId: 'gpt_image_2_5', settings: { aspect_ratio: '9:16' }, variants: 3, x: 340.5, y: -20 },
    { kind: 'video', name: 'Shot', modelId: 'new_model', settings: { duration: 8, sound: false } },
  ])
  const [mood, boat, shot] = nodes.map((node) => node.id)
  // In the order they were linked. What led to a Node or a Result that is gone is left out.
  expect(links.map(({ from, to, port }) => [from, to, port])).toEqual([[mood, shot, 'prompt'], [mood, boat, 'prompt']])
  const [kept, trashed, photo, lighthouse, anchor] = results
  expect(nodes[2]!.attached).toEqual({ start_image: [kept!.id], image_references: [photo!.id] })
  expect(kept).toMatchObject({
    nodeId: boat, status: 'kept', origin: 'generated', name: 'Boat', seed: 42, prompt: 'Fog over the water\n\nAn old boat',
    modelId: 'gpt_image_2_5', modelName: 'GPT Image 2.5', credits: 1, createdAt: 1_798_000_000_000, runId: null,
    settings: { prompt: 'An old boat', aspect_ratio: '9:16', image_references: [photo!.id] },
    madeFrom: `["gpt_image_2_5",{"prompt":"An old boat","aspect_ratio":"9:16","image_references":["${photo!.id}"]}]`,
  })
  expect(trashed).toMatchObject({ nodeId: boat, status: 'trashed', credits: 1 })
  expect(photo).toMatchObject({ nodeId: '', status: 'kept', origin: 'file', name: 'photo.jpg' })
  expect(lighthouse).toMatchObject({ status: 'kept' })
  expect(anchor).toMatchObject({ kind: '3d', file: null, seed: 9 })
  expect(await readFile((await core.fileOf(kept!.id))!, 'utf8')).toBe('boat-1')
  expect(await readFile((await core.fileOf(photo!.id))!, 'utf8')).toBe('photo-1')
  expect(await core.missingFiles(kept!.projectId)).toEqual([])
})

it('opens the Project that was open in the prototype, unless another was opened since', async () => {
  const core = await openTestCore()
  await core.importPrototype(stored(withFilm()))
  const { rows, lastProjectId } = await core.snapshot()
  expect(rows.projects.find((project) => project.id === lastProjectId)?.name).toBe('Harbour')

  const used = await openTestCore()
  const { id } = await newProject(used)
  await used.useProject(id)
  await used.importPrototype(stored(withFilm()))
  expect((await used.snapshot()).lastProjectId).toBe(id)
})

it('tells the window as one change that nobody made and that cannot be undone', async () => {
  const core = await openTestCore()
  const changes: unknown[] = []
  core.onChange((change) => changes.push(change))
  await core.importPrototype(stored(withFilm()))
  expect(changes).toMatchObject([{ revision: 1, actor: null }])
  expect(await core.activity()).toEqual([])
})

it('remembers the description of a Model that is used, so that its Node works without a connection', async () => {
  const core = await openTestCore()
  const model = { id: 'new_model', name: 'New Model', kind: 'video' as const, params: [{ name: 'prompt', type: 'string', default: null, required: true }], rules: [] }
  const known = { id: 'gpt_image_2_5', name: 'Old description', kind: 'image' as const, params: [], rules: [] }
  await core.importPrototype(stored({ ...withFilm(), details: { new_model: model, gpt_image_2_5: known, unused: { ...model, id: 'unused' } } }))
  const { models } = (await core.snapshot()).rows
  expect(models.find((each) => each.id === 'new_model')).toMatchObject({ name: 'New Model', listed: false, params: model.params })
  expect(models.find((each) => each.id === 'gpt_image_2_5')!.name).toBe('GPT Image 2.5')
  expect(models.some((each) => each.id === 'unused')).toBe(false)
})

it('changes nothing when nothing was made in the prototype', async () => {
  const core = await openTestCore()
  const before = await core.snapshot()
  const state = prototypeState()
  // Emptying a Port left an empty list behind, which nobody can see.
  state.projects[0]!.nodes[4]!.attached = { start_image: [] }
  expect(await core.importPrototype(stored(state))).toBeNull()
  expect(await core.snapshot()).toEqual({ ...before, lastProjectId: 'example' })
})

it('puts the example as the user changed it in the place of the untouched one', async () => {
  const core = await openTestCore()
  const state = withFilm()
  const [example] = state.projects
  example!.name = 'Rainy city, my way'
  example!.nodes = example!.nodes.filter((node) => node.name !== 'Max')
  example!.links = example!.links.filter((link) => link.from !== 'max' && link.to !== 'max')
  example!.results[1]!.status = 'trashed'
  await core.importPrototype(stored(state))
  expect(await names(core)).toEqual(['Rainy city, my way', 'Harbour'])
  const { nodes, links, results } = await boardNamed(core, 'Rainy city, my way')
  expect(nodes.map((node) => node.name)).toEqual(['Characters', 'Anna', 'Scenario', 'Scene 1'])
  expect(links).toHaveLength(3)
  expect(results.map((result) => `${result.name}: ${result.status}`)).toEqual(['Anna: kept', 'Anna: trashed', 'Max: new'])
  expect(await core.missingFiles('example')).toEqual([])
})

it('keeps both when the example was changed here and in the prototype', async () => {
  const core = await openTestCore()
  await accepted(core, 'write_text', { id: 'anna', text: 'Changed here' })
  const before = await boardNamed(core, 'Example: rainy city')
  const state = prototypeState()
  const [example] = state.projects
  example!.name = 'Changed there'
  example!.nodes[4]!.attached = { start_image: ['anna-1'] }
  example!.nodes[4]!.text = 'anna-1'
  example!.results[2]!.madeFrom = '["seedance_2_0",{"prompt":"anna-1","start_image":"anna-1"}]'
  await core.importPrototype(stored(state))
  expect(await names(core)).toEqual(['Example: rainy city', 'Changed there'])
  expect(await boardNamed(core, 'Example: rainy city')).toEqual(before)

  const { nodes, links, results } = await boardNamed(core, 'Changed there')
  expect(nodes.map((node) => node.name)).toEqual(['Characters', 'Anna', 'Max', 'Scenario', 'Scene 1'])
  expect(links).toHaveLength(5)
  const [anna] = results
  expect(anna!.id).not.toBe('anna-1')
  expect(nodes[4]!.attached).toEqual({ start_image: [anna!.id] })
  // Otherwise the Node would become Outdated only because it was imported.
  expect(results[2]!.madeFrom).toBe(`["seedance_2_0",{"prompt":"anna-1","start_image":"${anna!.id}"}]`)
})

it('brings Model groups without doubling the default ones', async () => {
  const core = await openTestCore()
  const state = prototypeState()
  state.groups[1] = { id: 'anime', name: 'Anime', modelIds: ['z_image'], aspectRatio: '1:1' }
  state.groups.push({ id: 'mine', name: 'Clips', modelIds: ['kling3_0'], aspectRatio: '9:16' })
  await core.importPrototype(stored(state))
  expect(await groups(core)).toEqual(['Image gens', 'Anime', 'Video gens', 'Music and voice', '3D', 'Clips'])
  const { modelGroups } = (await core.snapshot()).rows
  expect(modelGroups[1]).toMatchObject({ modelIds: ['z_image'], aspectRatio: '1:1' })
  expect(modelGroups[5]).toMatchObject({ modelIds: ['kling3_0'], aspectRatio: '9:16' })
})

it('leaves out the default Model groups that were deleted in the prototype', async () => {
  const core = await openTestCore()
  const state = prototypeState()
  state.groups = [...state.groups.filter(({ id }) => id === 'videos' || id === 'images'), { id: 'mine', name: 'Clips', modelIds: [], aspectRatio: null }]
  await core.importPrototype(stored(state))
  expect(await groups(core)).toEqual(['Image gens', 'Video gens', 'Clips'])
})

it('keeps the default Model groups that were changed here, also when they were deleted in the prototype', async () => {
  const core = await openTestCore()
  await accepted(core, 'change_model_group', { id: 'anime', name: 'Drawn here' })
  await accepted(core, 'create_model_group', { name: 'New here' })
  await core.importPrototype(stored({ ...prototypeState(), groups: [] }))
  expect(await groups(core)).toEqual(['Drawn here', 'New here'])
})

it('leaves alone what was already made in the new version', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  await film.add('text', 'Mine', 'My text')
  await accepted(core, 'change_model_group', { id: 'images', name: 'Pictures' })
  await accepted(core, 'change_model_group', { id: 'anime', name: 'Drawn here' })
  await accepted(core, 'delete_model_group', { id: '3d' })
  await accepted(core, 'create_model_group', { name: 'New here' })
  const board = await film.board()
  const state = withFilm()
  state.groups[1]!.name = 'Drawn there'
  await core.importPrototype(stored(state))

  expect(await names(core)).toEqual(['Example: rainy city', 'Film', 'Harbour'])
  expect(await film.board()).toEqual(board)
  expect(await groups(core)).toEqual(['Pictures', 'Drawn here', 'Video gens', 'Music and voice', 'New here', 'Drawn there'])
})

it('imports only once, also after what was imported was changed or deleted', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const state = withFilm()
  state.groups.push({ id: 'mine', name: 'Clips', modelIds: [], aspectRatio: null })
  await core.importPrototype(stored(state))
  const { nodes } = await boardNamed(core, 'Harbour')
  await accepted(core, 'delete_nodes', { ids: nodes.map((node) => node.id) })
  const { modelGroups } = (await core.snapshot()).rows
  await accepted(core, 'delete_model_group', { id: modelGroups.at(-1)!.id })
  const before = await core.snapshot()
  await core.close()

  // Also with a full disk there is nothing to say: nothing has to be saved.
  const again = await openTestCore(folder, { freeSpace: async () => 0 })
  expect(await again.importPrototype(stored(state))).toBeNull()
  expect(await again.snapshot()).toEqual(before)
  expect(await groups(again)).toEqual(DEFAULT_GROUPS)
})

it('imports nothing if one part fails, says so, and tries again at the next start', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const before = await core.snapshot()
  const doubled = withFilm()
  const last = { ...prototypeFilm(), id: 'last', name: 'Last', nodes: [prototypeNode('same', 'text', 'A', 0, 0), prototypeNode('same', 'text', 'B', 0, 0)], links: [], results: [] }
  doubled.projects.push(last)
  const failed = 'What you made in the prototype could not be brought into this version. It is still there, and HiggsFlow tries again at the next start.'
  for (const broken of [stored(doubled), stored({ projects: 'none' }), '{"state":']) expect(await core.importPrototype(broken)).toBe(failed)
  expect(await core.snapshot()).toEqual(before)
  await core.close()

  const full = await openTestCore(folder, { freeSpace: async () => 0 })
  expect(await full.importPrototype(stored(withFilm()))).toBe(
    'What you made in the prototype could not be brought into this version because the disk is almost full. It is still there. Free some space and start HiggsFlow again.',
  )
  await full.close()

  const next = await openTestCore(folder)
  expect(await next.importPrototype(stored(withFilm()))).toBeNull()
  expect(await names(next)).toEqual(['Example: rainy city', 'Harbour'])
})
