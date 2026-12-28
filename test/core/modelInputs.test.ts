import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Model } from '../../src/shared/types'
import recorded from '../unit/recordedModels.json'
import { accepted, emptyFolder, newProject, openTestCore, refused, testGenerator, USER } from './helper'

/** A core that knows the Models as Higgsfield described them, with a Project and a video that was kept. */
async function withVideo() {
  const models = recorded as Model[]
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator, models: {
    list: async () => models.map(({ id, name, kind }) => ({ id, name, kind })),
    get: async (id) => models.find((model) => model.id === id) ?? Promise.reject(new Error('no such Model')),
  } })
  const film = await newProject(core)
  const clip = await film.add('video', 'Clip', 'rain', 'magi_2')
  await film.act('generate', { id: clip })
  fake.finish('Clip')
  await expect.poll(() => film.results()).toEqual(['Clip: new'])
  const video = (await film.board()).results[0]!.id
  await film.act('keep_result', { id: video })
  return { core, fake, film, clip, video }
}

it('gives a Model its videos and pictures through Ports of their own, which undo empties again', async () => {
  const { core, fake, film, clip, video } = await withVideo()
  const larger = await film.add('video', 'Larger', '', 'video_upscale')
  await film.act('link', { from: clip, to: larger })
  expect(await film.links()).toEqual(['Clip > input_video of Larger'])
  // One file only: what comes last replaces what was there, and undo brings that back.
  await film.act('put_in_port', { nodeId: larger, resultId: video, port: 'input_video' })
  expect([await film.links(), (await film.node(larger)).attached]).toEqual([[], { input_video: [video] }])
  expect((await core.undo(USER, film.id)).ok).toBe(true)
  expect([await film.links(), (await film.node(larger)).attached]).toEqual([['Clip > input_video of Larger'], undefined])
  await film.act('generate', { id: larger })
  expect(fake.orders()[0]!.settings).toMatchObject({ input_video: video })

  const talk = await film.add('video', 'Talk', '', 'intone')
  const faces = [await film.picture(talk, 'anna.png', 'character_images'), await film.picture(talk, 'max.png', 'character_images')]
  const place = await film.picture(talk, 'street.png', 'location_image')
  expect(await refused(core, 'generate', { id: talk })).toBe('Add: audio references.')
  expect((await film.node(talk)).attached).toEqual({ character_images: faces, location_image: [place] })
  expect(await refused(core, 'link', { from: clip, to: talk, port: 'character_images' })).toBe('"character images" takes Image, and "Clip" gives Video.')
})

it('says before sending what the Model does not take, needs or cannot get here', async () => {
  const { core, fake, film, clip } = await withVideo()
  const scene = await film.add('video', 'Scene', 'x', 'gemini_omni_flash_1_1')
  await film.picture(scene, 'first.png', 'start_image')
  await film.act('link', { from: clip, to: scene })
  expect(await refused(core, 'generate', { id: scene })).toBe(
    'Gemini Omni Flash 1.1 does not take "first frame" and "video references" together. Empty "first frame" or empty "video references".',
  )
  await film.act('unlink', { ids: [(await film.board()).links[0]!.id] })
  await film.act('generate', { id: scene })
  expect(fake.orders()[0]!.settings).toMatchObject({ mode: 'image-to-video' })

  const smooth = await film.add('video', 'Smooth', '', 'fps_boost')
  await film.act('link', { from: clip, to: smooth })
  expect(await refused(core, 'generate', { id: smooth })).toBe('Set "fps" and "variant" first.')
  await film.act('change_setting', { id: smooth, name: 'fps', value: 60 })
  await film.act('change_setting', { id: smooth, name: 'variant', value: 'topaz' })
  await film.act('generate', { id: smooth })

  const dance = await film.add('3d', 'Dance', '', 'meshy_multi_animation')
  expect(await refused(core, 'generate', { id: dance })).toBe(
    'Meshy Multi Animation needs "animation action ids", which HiggsFlow does not support. Choose another model.',
  )
})

it('keeps what is in these Ports, and what was sent through them, in a Project file', async () => {
  const { core, fake, film, clip, video } = await withVideo()
  const larger = await film.add('video', 'Larger', '', 'video_upscale')
  await film.act('link', { from: clip, to: larger })
  await film.act('generate', { id: larger })
  fake.finish('Larger')
  await expect.poll(() => film.results()).toEqual(['Clip: kept', 'Larger: new'])
  const talk = await film.add('video', 'Talk', '', 'intone')
  await film.act('put_in_port', { nodeId: talk, resultId: video, port: 'video' })
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const { id } = await accepted<{ id: string }>(core, 'import_project', { path })
  const { rows } = await core.snapshot()
  const [kept, made] = rows.results.filter(({ projectId }) => projectId === id)
  expect(kept!.id).not.toBe(video)
  expect(made!.settings).toMatchObject({ input_video: kept!.id })
  expect(rows.links.filter(({ projectId }) => projectId === id).map(({ port }) => port)).toEqual(['input_video'])
  expect(rows.attachedAssets.filter(({ projectId }) => projectId === id).map(({ port, resultId }) => [port, resultId])).toEqual([['video', kept!.id]])
})
