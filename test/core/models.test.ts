import { expect, it } from 'vitest'
import type { ModelSource } from '../../src/core'
import type { Model } from '../../src/shared/types'
import { inputPorts } from '../../src/shared/ports'
import { accepted, ENOUGH, newDataFolder, newProject, openTestCore, refused, USER } from './helper'

const veo = (more: Partial<Model> = {}): Model => ({
  id: 'veo3_1', name: 'Veo 3.1', kind: 'video', rules: [],
  params: [
    { name: 'prompt', type: 'string', default: null, required: true },
    { name: 'start_image', type: 'object|null', default: null, required: false },
    // Keys that a database could put into another order.
    { name: 'camera', type: 'object', default: { zoom: 1, a: 2 }, required: false },
    { name: 'aspect_ratio', type: 'string', default: '16:9', required: false, enum: ['16:9', '9:16'] },
  ],
  ...more,
})

/** Higgsfield as the core sees it, which can be out of reach. */
function testModels(all: Model[]) {
  const asked: string[] = []
  const state = { online: true, all }
  const answer = <T>(value: () => T): Promise<T> => (state.online ? Promise.resolve().then(value) : Promise.reject(new Error('offline')))
  const source: ModelSource = {
    list: () => answer(() => state.all.map(({ id, name, kind }) => ({ id, name, kind }))),
    get: (id) => {
      asked.push(id)
      return answer(() => {
        const model = state.all.find((each) => each.id === id)
        if (!model) throw new Error('no such model')
        return model
      })
    },
  }
  return { source, state, asked }
}

it('has a few Models before Higgsfield ever answered', async () => {
  const core = await openTestCore()
  expect(await core.refreshModels()).toBe(false)
  const { models } = (await core.snapshot()).rows
  expect(models.filter((model) => model.listed).map((model) => model.name)).toContain('Kling v3.0')
})

it('works offline with a Model that was used before', async () => {
  const folder = await newDataFolder()
  const higgsfield = testModels([veo()])
  const core = await openTestCore(folder, { models: higgsfield.source })
  expect(await core.refreshModels()).toBe(true)
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene', 'rain', 'veo3_1')
  await film.act('change_setting', { id: scene, name: 'aspect_ratio', value: '9:16' })
  await core.close()

  higgsfield.state.online = false
  const again = await openTestCore(folder, { models: higgsfield.source })
  expect(await again.refreshModels()).toBe(false)
  const { models } = (await again.snapshot()).rows
  const known = models.find((model) => model.id === 'veo3_1')!
  expect(JSON.stringify(known.params)).toBe(JSON.stringify(veo().params))
  const node = (await film.board(again)).nodes[0]!
  expect(inputPorts(node, veo(), []).map((port) => port.id)).toEqual(['prompt', 'start_image'])
  await accepted(again, 'change_setting', { id: scene, name: 'aspect_ratio', value: '16:9' })
  const anna = await accepted<{ id: string }>(again, 'add_node', { projectId: film.id, kind: 'image', x: 0, y: 0 })
  await accepted(again, 'link', { from: anna.id, to: scene, port: 'start_image' })
})

it('adds a Node at once and reads the description of its Model afterwards', async () => {
  const higgsfield = testModels([veo()])
  const core = await openTestCore(undefined, { models: higgsfield.source })
  await core.refreshModels()
  expect(higgsfield.asked).not.toContain('veo3_1')
  const film = await newProject(core)
  const params = async () => (await core.snapshot()).rows.models.find((model) => model.id === 'veo3_1')!.params
  higgsfield.state.online = false
  const scene = await film.add('video', 'Scene')
  expect((await film.node(scene)).modelId).toBe('veo3_1')
  expect(await params()).toBeNull()
  expect(await refused(core, 'generate', { id: scene, credits: ENOUGH })).toBe(
    'The settings of Veo 3.1 could not be read from Higgsfield. Check your connection and try again.',
  )
  higgsfield.state.online = true
  await film.add('video', 'Scene 2')
  await expect.poll(params).toEqual(veo().params)
})

it('reads a description when an Action needs it, while others go on', async () => {
  const higgsfield = testModels([veo()])
  let answer = () => {}
  const get = higgsfield.source.get
  higgsfield.source.get = async (id) => {
    if (id === 'veo3_1') await new Promise<void>((resolve) => { answer = resolve })
    return get(id)
  }
  const core = await openTestCore(undefined, { models: higgsfield.source })
  await core.refreshModels()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  const chosen = film.act('choose_model', { id: scene, modelId: 'veo3_1', groupId: 'anime' })
  await film.act('write_text', { id: scene, text: 'rain' })
  expect((await film.node(scene)).text).toBe('rain')
  await expect.poll(() => { answer(); return higgsfield.asked }).toContain('veo3_1')
  await chosen
  expect((await film.node(scene)).settings).toEqual({ aspect_ratio: '9:16' })
  // Reading a Model is nobody's Action.
  expect((await core.activity()).map((entry) => entry.actions[0])).toEqual(['choose_model', 'write_text', 'add_node', 'create_project'])
})

it('follows what Higgsfield changes, and keeps a Model in use that it no longer offers', async () => {
  const higgsfield = testModels([veo()])
  const core = await openTestCore(undefined, { models: higgsfield.source })
  await core.refreshModels()
  const film = await newProject(core)
  await film.add('video', 'Scene', '', 'veo3_1')
  const known = async () => (await core.snapshot()).rows.models.find((model) => model.id === 'veo3_1')!
  await expect.poll(async () => (await known()).params).toHaveLength(4)

  higgsfield.state.all = [veo({ name: 'Veo 3.1 Pro', params: veo().params.slice(0, 1) })]
  await core.refreshModels()
  expect(await known()).toMatchObject({ name: 'Veo 3.1 Pro', listed: true, params: [{ name: 'prompt' }] })
  const { revision } = await core.snapshot()
  await core.refreshModels()
  expect((await core.snapshot()).revision).toBe(revision) // nothing new

  higgsfield.state.all = []
  await core.refreshModels()
  expect(await known()).toMatchObject({ listed: false, params: [{ name: 'prompt' }] })
})

it('saves the choice of a Model when the app quits while its description is read, and refuses what needs it', async () => {
  const folder = await newDataFolder()
  const asked: string[] = []
  const known = testModels([veo()])
  const core = await openTestCore(folder, { models: { ...known.source, get: (id) => { asked.push(id); return new Promise(() => {}) } } })
  const film = await newProject(core)
  const [anna, scene, other] = [await film.add('image', 'Anna'), await film.add('video', 'Scene', 'rain'), await film.add('video', 'Other', 'x')]
  const listed = core.refreshModels()
  await expect.poll(async () => (await core.snapshot()).rows.models.some(({ id }) => id === 'veo3_1')).toBe(true)
  const chosen = core.run(USER, 'choose_model', { id: scene, modelId: 'veo3_1', groupId: 'anime' })
  await expect.poll(() => asked).toContain('veo3_1')
  await accepted(core, 'rename_node', { id: other, name: 'Clip' })
  // Asked for in the moment before.
  const together = core.runTogether(USER, [
    { action: 'choose_model', input: { id: other, modelId: 'veo3_1' } }, { action: 'link', input: { from: anna, to: other, port: 'start_image' } },
  ])
  const generated = core.runTogether(USER, [{ action: 'choose_model', input: { id: other, modelId: 'veo3_1' } }, { action: 'generate', input: { id: other, credits: ENOUGH } }])
  await accepted(core, 'rename_node', { id: anna, name: 'Hanna' })
  const begun = Date.now()
  await core.close()
  // Higgsfield never answers here.
  expect(Date.now() - begun).toBeLessThan(25_000)
  const NOT_READ = 'The settings of Veo 3.1 could not be read from Higgsfield. Check your connection and try again.'
  expect(await chosen).toMatchObject({ ok: true })
  expect(await together).toMatchObject({ ok: false, reason: NOT_READ })
  expect(await generated).toMatchObject({ ok: false, reason: NOT_READ })
  void listed

  const { nodes, links } = await film.board(await openTestCore(folder))
  expect(nodes.map(({ name, settings }) => [name, settings])).toEqual([['Hanna', {}], ['Scene', {}], ['Clip', {}]])
  expect(nodes[1]!.modelId).toBe('veo3_1')
  expect(nodes[2]!.modelId).not.toBe('veo3_1')
  expect(links).toEqual([])
})
