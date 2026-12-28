import { expect, it } from 'vitest'
import type { Model, ModelSummary } from '../../src/shared/types'
import { USER } from '../core/helper'
import { recordedModel } from '../standIn'
import { sharedCore, startIn } from './helper'

/** Higgsfield's list as the CLI gave it, in part, and one Model whose description cannot be read. */
let list: ModelSummary[] = [
  { id: 'z_image', name: 'Z Image', kind: 'image' },
  { id: 'gpt_image_2_5', name: 'GPT Image 2.5', kind: 'image' },
  { id: 'soul_cast', name: 'Soul Cast', kind: 'image' },
  { id: 'kling3_0', name: 'Kling v3.0', kind: 'video' },
  { id: 'seedance_2_0', name: 'Seedance 2.0', kind: 'video' },
  { id: 'veo3_1', name: 'Veo 3.1', kind: 'video' },
]
/** Not among the samples HiggsFlow starts with and on no Node, so it is read only when somebody asks. */
const VEO: Model = {
  id: 'veo3_1', name: 'Veo 3.1', kind: 'video',
  params: [
    { name: 'prompt', type: 'string', default: null, required: true },
    { name: 'start_image', type: 'object|null', default: null, required: false },
    { name: 'video_references', type: 'array', default: null, required: false },
    { name: 'duration', type: 'integer', default: 8, required: false, enum: [4, 6, 8] },
    { name: 'style', type: 'string|null', default: null, required: true },
    { name: 'sound', type: 'boolean', default: true, required: false },
    { name: 'folder_id', type: 'string|null', default: null, required: false },
  ],
  rules: [{ cel: 'params.style != "none" || params.sound', message: 'Without a style there has to be sound.' }],
}
const wild = '\u0001ж漢🎬"\n'.repeat(300)
/** As large as nobody makes one. */
const HUGE: Model = {
  id: 'huge', name: wild, kind: 'image',
  params: Array.from({ length: 40 }, (_, index) => ({ name: `${index} ${wild}`, type: wild, default: wild, required: true, enum: Array.from({ length: 15 }, () => wild) })),
  rules: Array.from({ length: 60 }, (_, index) => ({ cel: 'true', message: `${index} ${wild}` })),
}
/** As Higgsfield describes them. */
const RECORDED = ['intone', 'gemini_omni_flash_1_1', 'meshy_multi_animation', 'nano_banana_2_ai_stylist', 'kling3_0']
const asked: string[] = []
const shared = sharedCore({ models: {
  list: async () => list,
  async get(id): Promise<Model> {
    asked.push(id)
    if (id === 'veo3_1') return VEO
    if (id === 'huge') return HUGE
    if (RECORDED.includes(id)) return recordedModel(id)
    throw new Error('No connection')
  },
} })
async function start(name: string) {
  const started = await startIn(shared(), name)
  await shared().refreshModels()
  return started
}

interface Found { models: { id: string }[] }
const ids = ({ models }: Found) => models.map(({ id }) => id)

it('finds Models by kind and words, those of the user first', async () => {
  const { film, agent } = await start('Search')
  await film.act('change_model_group', { id: 'images', modelIds: ['z_image'] })
  await film.act('change_model_group', { id: 'videos', modelIds: ['veo3_1', 'kling3_0'] })
  const { id: quick } = await film.act('create_model_group', { name: 'Quick', modelIds: ['kling3_0'] })
  expect(await agent.read('search_models', { kind: 'video' })).toEqual({ models: [
    { id: 'veo3_1', name: 'Veo 3.1', kind: 'video', groups: ['Video gens'] },
    { id: 'kling3_0', name: 'Kling v3.0', kind: 'video', groups: ['Video gens', 'Quick'] },
    { id: 'seedance_2_0', name: 'Seedance 2.0', kind: 'video' },
  ] })
  expect(ids(await agent.read('search_models'))).toEqual(['z_image', 'veo3_1', 'kling3_0', 'gpt_image_2_5', 'soul_cast', 'seedance_2_0'])
  // As in the window: each word somewhere in the name or the id.
  expect(ids(await agent.read('search_models', { words: ' 3  KLING ' }))).toEqual(['kling3_0'])
  expect(ids(await agent.read('search_models', { words: 'image', kind: 'video' }))).toEqual([])
  expect(await agent.refused('search_models', { kind: 'text' })).toBe('"kind" must be one of: image, video, audio, 3d.')
  await film.act('delete_model_group', { id: quick })
})

it('gives the Ports, settings and rules of a Model, and reads them from Higgsfield if need be', async () => {
  const { film, agent } = await start('Read')
  await film.act('change_model_group', { id: 'videos', modelIds: ['veo3_1'] })
  const veo = {
    id: 'veo3_1', name: 'Veo 3.1', kind: 'video', groups: ['Video gens'],
    ports: { prompt: 'prompt, several texts', start_image: 'first frame, one picture', video_references: 'video references, several videos' },
    settings: [
      { name: 'duration', type: 'integer', default: 8, values: [4, 6, 8] },
      { name: 'style', type: 'string|null', default: null, required: true },
      { name: 'sound', type: 'boolean', default: true },
    ],
    rules: ['Without a style there has to be sound.'],
  }
  expect(await agent.read('read_model', { id: 'veo3_1' })).toEqual(veo)
  expect(await agent.read('read_model', { id: 'veo3_1' })).toEqual(veo)
  expect(asked.filter((id) => id === 'veo3_1')).toHaveLength(1)
  // Known from before, but no longer in the list.
  expect(await agent.read('read_model', { id: 'sonilo_music' })).toEqual({
    id: 'sonilo_music', name: 'Sonilo Music', kind: 'audio', notOffered: true, groups: ['Music and voice'], ports: { prompt: 'prompt, several texts' },
    settings: [{ name: 'duration', type: 'number', default: null, required: true }],
  })

  expect(await agent.refused('read_model', { id: 'soul_cast' })).toBe('What this Model takes could not be read from Higgsfield. Try again later.')
  expect(await agent.refused('read_model', { id: 'made_up' })).toBe('HiggsFlow knows no Model with this id. search_models gives the ids.')
})

it('gives every Port a Model has, and says which mode follows them and what HiggsFlow cannot give it', async () => {
  const { agent } = await start('Recorded')
  interface Read { ports: Record<string, string>; settings: { name: string }[]; cannotGenerate?: string }
  const read = (id: string) => agent.read<Read>('read_model', { id })
  const setting = ({ settings }: Read, wanted: string) => settings.find(({ name }) => name === wanted)
  const intone = await read('intone')
  expect(intone.ports).toEqual({
    prompt: 'prompt, several texts', character_images: 'character images, several pictures', location_image: 'location image, one picture',
    video: 'video, one video', audio_references: 'audio references, several sounds',
  })
  expect(intone).not.toHaveProperty('cannotGenerate')

  // Higgsfield requires this mode, but nobody has to set it.
  expect(setting(await read('gemini_omni_flash_1_1'), 'mode')).toEqual({
    name: 'mode', type: 'string', default: null, values: ['text-to-video', 'image-to-video', 'reference-to-video', 'edit'],
    automatic: 'Unless it is set, HiggsFlow picks the one that fits what is in the Ports.',
  })
  // This one costs more or less, so it is chosen by somebody.
  expect(setting(await read('kling3_0'), 'mode')).not.toHaveProperty('automatic')

  const animation = await read('meshy_multi_animation')
  expect(animation.ports).toEqual({ model_url: '3D model, one 3D model' })
  expect(animation.cannotGenerate).toBe('Meshy Multi Animation needs "animation action ids", which HiggsFlow does not support. Choose another model.')
  // Only a rule says it.
  expect((await read('nano_banana_2_ai_stylist')).cannotGenerate).toMatch(/HiggsFlow does not support that\. Choose another model\.$/)
})

it('gives the Model groups of the user with every Model in them, also one that Higgsfield offers no more', async () => {
  const { film, agent } = await start('Groups')
  for (const id of ['images', 'anime', 'sound', '3d']) await film.act('delete_model_group', { id })
  await film.act('change_model_group', { id: 'videos', name: 'Clips', modelIds: ['kling3_0', 'gone_1_0', 'sonilo_music'], aspectRatio: '9:16' })
  const { id } = await film.act('create_model_group', { name: 'Later' })
  expect(await agent.read('read_model_groups')).toEqual({ groups: [
    {
      id: 'videos', name: 'Clips', aspectRatio: '9:16', models: [
        { id: 'kling3_0', name: 'Kling v3.0', kind: 'video' }, { id: 'gone_1_0', notOffered: true },
        { id: 'sonilo_music', name: 'Sonilo Music', kind: 'audio', notOffered: true },
      ],
    },
    { id, name: 'Later', aspectRatio: null, models: [] },
  ] })
})

it('stays small whatever Models and Model groups hold, and gives all of them in parts', async () => {
  const { core, agent } = await start('Large')
  list = [...Array.from({ length: 150 }, (_, index) => ({ id: `model_${index}`, name: `${index} ${wild}`, kind: 'audio' as const })), { id: 'huge', name: wild, kind: 'image' }]
  await core.refreshModels()
  const modelIds = list.map(({ id }) => id)
  const groups = Array.from({ length: 12 }, () => ({ action: 'create_model_group', input: { name: wild, modelIds } }))
  expect(await core.runTogether(USER, groups)).toMatchObject({ ok: true })

  /** Reads on as the answers say. Each has to stay small. */
  async function all(name: string, input: Record<string, unknown>, field: string): Promise<unknown[]> {
    const got: unknown[] = []
    for (let from: number | undefined = 0; from !== undefined;) {
      const { text } = await agent.textOf(name, { ...input, from })
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(30_000)
      const { more, ...answer } = JSON.parse(text) as { more?: string; [field: string]: unknown }
      got.push(...((answer[field] ?? []) as unknown[]))
      from = more === undefined ? undefined : Number(/from (\d+)/.exec(more)![1])
    }
    return got
  }
  expect((await all('search_models', {}, 'models')).map((model) => (model as { id: string }).id).toSorted()).toEqual(modelIds.toSorted())
  expect(await all('read_model_groups', {}, 'groups')).toHaveLength((await core.snapshot()).rows.modelGroups.length)
  expect(await all('read_model', { id: 'huge' }, 'settings')).toHaveLength(40)
  expect(await all('read_model', { id: 'huge' }, 'rules')).toHaveLength(60)
})
