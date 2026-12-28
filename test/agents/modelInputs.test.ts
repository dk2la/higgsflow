import { expect, it } from 'vitest'
import { recordedModel } from '../standIn'
import { sharedCore, startIn } from './helper'

const shared = sharedCore({ models: { list: async () => [], get: async (id) => recordedModel(id) } })

it('tells an Agent what the user sees of what a Model takes, needs and refuses', async () => {
  const { film, agent } = await startIn(shared(), 'Film')
  const face = await film.add('image', 'Face', 'a face', 'gpt_image_2_5')
  const clip = await film.add('video', 'Clip', 'rain', 'seedance_2_5')
  const node = (id: string) => agent.read<{ ports: object; settings: object; problems?: string[] }>('read_node', { id })
  expect((await node(clip)).settings).toMatchObject({ mode: 't2v' })
  // Nothing is kept in the Face yet, but the mode on the Board already counts its Link.
  await film.act('link', { from: face, to: clip })
  expect(await node(clip)).toMatchObject({ settings: { mode: 'omni_reference' }, problems: ['Keep a result in "Face" first.'] })
  await agent.read('change_setting', { id: clip, name: 'mode', value: 't2v' })
  expect(await node(clip)).toMatchObject({ settings: { mode: 't2v' }, problems: [
    'Keep a result in "Face" first.',
    'Mode \'t2v\' does not accept reference media. Empty "image references" or set "mode" to "omni_reference".',
  ] })
  await agent.read('change_setting', { id: clip, name: 'mode', value: null })
  expect(await node(clip)).toMatchObject({ settings: { mode: 'omni_reference' }, problems: ['Keep a result in "Face" first.'] })

  expect((await node(await film.add('audio', 'Music', 'piano', 'sonilo_music'))).problems).toEqual(['Set "duration" first.'])
  expect((await node(await film.add('video', 'Talk', '', 'intone'))).ports).toMatchObject({
    character_images: 'character images, several pictures', location_image: 'location image, one picture',
  })
})
