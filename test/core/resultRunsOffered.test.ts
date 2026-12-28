import { readFile, rm, writeFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { recordedModel } from '../standIn'
import { ENOUGH, GLB, pictureFile, refused } from './helper'
import { filmWithAnna, FOX, OFFERED } from './portrait'

it('upscales with the first Model that names a price, to the smallest size that is large enough', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  await at.project.act('upscale_result', { id: portrait.id, times: 2, credits: 2 })
  await at.fake.finish('Anna')
  await at.arrived(2)
  expect(at.fake.sent.at(-1)).toMatchObject({
    model: { id: 'bytedance_image_upscale' }, settings: { image_references: [portrait.id], resolution: '2k', remove_bg: false },
  })
  // The user can choose the other, which takes a size in pixels.
  at.fake.answers.price = async () => ({ credits: 3 })
  await at.project.act('upscale_result', { id: portrait.id, times: 4, credits: 3, model: 'topaz_image' })
  await at.fake.finish('Anna')
  await at.arrived(3)
  expect(at.fake.sent.at(-1)).toMatchObject({
    model: { id: 'topaz_image' }, settings: { image_references: [portrait.id], output_width: 640, output_height: 400, variant: 'Standard V2' },
  })
  // Now that it names one, it comes first.
  await at.project.act('upscale_result', { id: portrait.id, times: 2, credits: 3 })
  await vi.waitFor(() => expect(at.fake.sent.at(-1)).toMatchObject({ model: { id: 'topaz_image' }, settings: { output_width: 320, output_height: 200 } }))
})

it('says the Credits before it sends anything, and takes no more than was agreed', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  const sent = at.fake.sent.length
  const refusal = (input: object, action = 'upscale_result') => refused(at.core, action, { id: portrait.id, credits: ENOUGH, ...input })
  expect(await at.core.offer({ resultId: portrait.id, action: 'remove_background' })).toEqual({
    models: [{ id: 'image_background_remover', name: recordedModel('image_background_remover').name }], modelId: 'image_background_remover', sizes: [], price: { credits: 1 },
  })
  expect(await refusal({ credits: 0.5 }, 'remove_background')).toBe('Removing the background of "Anna" takes 1 credit now, not 0.5. Nothing was sent.')
  expect(await refusal({ credits: 0, times: 2 })).toBe('Upscaling "Anna" takes 2 credits, which was not known before. Nothing was sent. Try again if that is fine.')
  expect(await refusal({ times: 2, model: 'topaz_image' }))
    .toBe('It is not known how many credits upscaling "Anna" takes, so nothing was sent. Higgsfield names no price for this model.')
  at.fake.answers.left = async () => 1
  expect(await refusal({ times: 2 })).toBe('Upscaling "Anna" takes 2 credits, but you have only 1 credit left for it. Nothing was sent.')
  expect(at.fake.sent).toHaveLength(sent)
  expect(await at.runs()).toHaveLength(1)
})

it('offers only what the Model can make, and says why for everything else', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  const offer = (modelId?: string, times?: 2 | 4) => at.core.offer({ resultId: portrait.id, action: 'upscale_result', modelId, times })
  expect(await offer()).toEqual({
    models: [{ id: 'topaz_image', name: 'Topaz' }, { id: 'bytedance_image_upscale', name: 'Bytedance Image Upscale' }], modelId: 'bytedance_image_upscale',
    sizes: [{ times: 2, makes: '2k', why: null }, { times: 4, makes: '2k', why: null }], price: { credits: 2 },
  })
  expect(await offer('topaz_image', 4)).toMatchObject({
    modelId: 'topaz_image', sizes: [{ times: 2, makes: '320 × 200' }, { times: 4, makes: '640 × 400' }], price: { unknown: 'Higgsfield names no price for this model.' },
  })
  // A picture of 1500 × 900.
  const large = await readFile(FOX)
  large.writeUInt32BE(1500, 16)
  large.writeUInt32BE(900, 20)
  await writeFile((await at.core.fileOf(portrait.id))!, large)
  const tooLarge = '4 times as large would be 6000 × 3600. Bytedance Image Upscale makes at most 4k.'
  expect((await offer()).sizes).toEqual([{ times: 2, makes: '4k', why: null }, { times: 4, makes: null, why: tooLarge }])
  expect((await offer('bytedance_image_upscale', 4)).price).toEqual({ unknown: tooLarge })
  expect(await refused(at.core, 'upscale_result', { id: portrait.id, times: 4, model: 'bytedance_image_upscale', credits: ENOUGH })).toBe(tooLarge)
  // One that says how large it is in no way the app knows.
  await writeFile((await at.core.fileOf(portrait.id))!, '<svg/>')
  expect((await offer()).price).toEqual({ unknown: 'Its file does not say how large it is, so HiggsFlow cannot upscale it.' })
  // That does not matter for this.
  expect((await at.core.offer({ resultId: portrait.id, action: 'remove_background' })).price).toEqual({ credits: 1 })
})

it('says what keeps it from a Result, whoever asks', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  const why = async (id: string) => {
    const { price } = await at.core.offer({ resultId: id, action: 'remove_background' })
    const reason = await refused(at.core, 'remove_background', { id, credits: ENOUGH })
    expect(price).toEqual({ unknown: reason })
    return reason
  }
  const dragon = await at.project.act('add_file', { nodeId: await at.project.add('3d', 'Dragon'), path: await pictureFile('dragon.glb', GLB) })
  expect(await why(dragon.id)).toBe('Only a picture or a video has a background to remove.')
  await at.project.act('trash_result', { id: portrait.id })
  expect(await why(portrait.id)).toBe('"Anna" is in the Trash. Restore it first.')
  await at.project.act('restore_result', { id: portrait.id })
  await rm((await at.core.fileOf(portrait.id))!)
  expect(await why(portrait.id)).toBe(`The file "${portrait.file}" is missing from the folder of this Project. Put it back, or use another Asset.`)
  expect(await refused(at.core, 'upscale_result', { id: portrait.id, times: 3, credits: 2 })).toBe('"times" must be one of: 2, 4.')
  expect(await refused(at.core, 'remove_background', { id: 'gone', credits: 2 })).toBe('This Result no longer exists.')
  await expect(at.core.offer({ resultId: 'gone', action: 'remove_background' })).resolves.toMatchObject({ models: [], modelId: null, price: { unknown: 'This Result no longer exists.' } })
})

it('says when Higgsfield offers no Model for it any more, and takes the next one of the list', async () => {
  const without = await filmWithAnna({ offered: OFFERED.filter((id) => id !== 'bytedance_image_upscale' && id !== 'image_background_remover') })
  const portrait = await without.portrait()
  expect(await without.core.offer({ resultId: portrait.id, action: 'remove_background' })).toMatchObject({
    models: [], modelId: null, price: { unknown: 'Higgsfield does not offer a Model for this at the moment.' },
  })
  expect(await without.core.offer({ resultId: portrait.id, action: 'upscale_result' })).toMatchObject({ models: [{ id: 'topaz_image' }], modelId: 'topaz_image' })
  expect(await refused(without.core, 'upscale_result', { id: portrait.id, times: 2, model: 'bytedance_image_upscale', credits: ENOUGH }))
    .toBe('This cannot be done with bytedance_image_upscale. Use one of: Topaz (topaz_image).')
  expect(await refused(without.core, 'upscale_result', { id: portrait.id, times: 2, model: 'gpt_image_2_5', credits: ENOUGH }))
    .toBe('This cannot be done with GPT Image 2.5. Use one of: Topaz (topaz_image).')
})

it('does not take the Models it knows from its samples for all that Higgsfield offers', async () => {
  const at = await filmWithAnna({ models: { list: () => Promise.reject(new Error('offline')), get: async (id) => recordedModel(id) } })
  const { id } = await at.project.act('add_file', { nodeId: at.anna, path: await pictureFile('me.png') })
  expect(await at.core.offer({ resultId: id, action: 'remove_background' })).toMatchObject({ modelId: 'image_background_remover', price: { credits: 1 } })
  const offline = await filmWithAnna({ models: { list: () => Promise.reject(new Error('offline')), get: () => Promise.reject(new Error('offline')) } })
  const own = await offline.project.act('add_file', { nodeId: offline.anna, path: await pictureFile('me.png') })
  expect((await offline.core.offer({ resultId: own.id, action: 'remove_background' })).price)
    .toEqual({ unknown: 'What Higgsfield’s models for this take could not be read. Check your connection and try again.' })
})
