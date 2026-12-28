import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Refusal } from '../../src/core'
import { testGenerator, USER, videoFile } from '../core/helper'
import { jobIs, recordedModel } from '../standIn'
import { noEstimate } from '../standIn/failures'
import { sharedCore, startIn } from './helper'
import { withCli } from './withCli'

const { generator, answers, finish, fail, sent } = testGenerator()
answers.price = async ({ model }) => {
  if (model.id.startsWith('topaz')) throw new Refusal('Higgsfield names no price for this model.')
  return { credits: model.id.includes('background') ? 1 : 2 }
}
const OFFERED = ['topaz_image', 'bytedance_image_upscale', 'image_background_remover', 'gpt_image_2_5']
const shared = sharedCore({ generator, models: { list: async () => OFFERED.map(recordedModel), get: async (id) => recordedModel(id) } })

/** A Project with a Node on which one picture of 160 × 100 was generated. */
async function start(name: string) {
  const { core, film, agent } = await startIn(shared(), name)
  await core.refreshModels()
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  await film.generate(anna)
  await finish('Anna', (await readFile(join(import.meta.dirname, '..', 'media', 'fox.png'))).toString('hex').replace(/../g, '%$&'))
  await vi.waitFor(async () => expect(await film.results()).toHaveLength(1))
  const portrait = (await film.board()).results[0]!
  return { core, film, agent, anna, portrait: { id: portrait.id, name: 'Anna' } }
}
interface Asked { approval: { id: string; runs: unknown[]; credits: number } }

it('tells an Agent what it would take, asks the user for it, and says later what came of it', async () => {
  const { core, film, agent, anna, portrait } = await start('Asked')
  const before = sent.length
  expect(await agent.read('read_result_price', { resultId: portrait.id, action: 'upscale_result', times: 4 })).toEqual({
    result: portrait, action: 'upscale_result', model: { id: 'bytedance_image_upscale', name: 'Bytedance Image Upscale' },
    models: [{ id: 'topaz_image', name: 'Topaz' }, { id: 'bytedance_image_upscale', name: 'Bytedance Image Upscale' }],
    sizes: [{ times: 2, makes: '2k' }, { times: 4, makes: '2k' }], credits: 2,
  })
  expect(await agent.read('read_result_price', { resultId: portrait.id, action: 'upscale_result', model: 'topaz_image' }))
    .toMatchObject({ credits: null, reason: 'Higgsfield names no price for this model.', sizes: [{ makes: '320 × 200' }, { makes: '640 × 400' }] })
  expect(await agent.read('read_result_price', { resultId: portrait.id, action: 'remove_background' })).toMatchObject({ credits: 1 })
  expect(await agent.refused('read_result_price', { resultId: 'gone', action: 'remove_background' })).toBe('This Result no longer exists.')

  // Each thing to do with a Result waits for itself, and so does what the Node is to generate.
  const cutting = await agent.read<Asked>('remove_background', { id: portrait.id, credits: 1 })
  expect(cutting).toMatchObject({ done: false, approval: { runs: [{ node: { id: anna, name: 'Anna' }, action: 'remove_background', results: 1, credits: 1 }], credits: 1 } })
  const upscaling = await agent.read<Asked>('upscale_result', { id: portrait.id, times: 2, credits: 2 })
  await agent.read<Asked>('generate', { id: anna, credits: 2 })
  expect(core.approvals()).toHaveLength(3)
  expect(sent).toHaveLength(before)

  expect(await core.approve(USER, upscaling.approval.id)).toEqual({ ok: true })
  const { results: [{ id: run }] } = await agent.read<{ results: [{ id: string }] }>('wait_for_approval', { id: upscaling.approval.id })
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ actionsOnResults: [{ run, action: 'upscale_result', result: portrait }] })
  // Its Node does not generate.
  expect(await agent.read('read_node', { id: anna })).not.toHaveProperty('generating')
  await finish('Anna')
  expect(await agent.read('wait_for_run', { id: run })).toMatchObject({ state: 'done', action: 'upscale_result', result: portrait, node: { id: anna }, results: [{ name: 'Anna' }], creditsUsed: 2 })
  expect(await agent.read('read_node', { id: anna })).toMatchObject({
    results: [{ model: 'Bytedance Image Upscale', credits: 2, upscaledFrom: portrait }, { ...portrait, model: 'GPT Image 2.5' }],
  })

  expect(await core.approve(USER, cutting.approval.id)).toEqual({ ok: true })
  await fail('Anna', new Refusal('Higgsfield could not make it.'))
  await vi.waitFor(async () => expect(await agent.read('read_node', { id: anna })).toMatchObject({
    workNotDone: ['Removing the background of "Anna": The result did not arrive: Higgsfield could not make it. You can try again.'],
  }))
  // A copy on the Board knows it as well.
  const { results } = await film.board()
  const { nodeId } = await film.act('put_result_on_board', { id: results[1]!.id, x: 0, y: 0 }) as unknown as { nodeId: string }
  expect(await agent.read('read_node', { id: nodeId })).toMatchObject({ results: [{ upscaledFrom: portrait }] })
})

it('takes them from the Budget without asking, like any other Run', async () => {
  const { core, film, agent, anna, portrait } = await start('Budget')
  await film.act('set_budget', { id: film.id, credits: 3 })
  expect(await agent.read('read_result_price', { resultId: portrait.id, action: 'upscale_result' })).toMatchObject({ credits: 2, budgetLeft: 3 })
  expect(await agent.read('upscale_result', { id: portrait.id, times: 2, credits: 2 })).toMatchObject({ done: true, budgetLeft: 1 })
  expect(await agent.read('upscale_result', { id: portrait.id, times: 2, credits: 2 }).catch(String)).toContain('already being upscaled')
  const { id } = await film.act('add_file', { nodeId: anna, path: await videoFile('me.png', 'fox.png') })
  // The rest does not fit any more.
  expect(await agent.read('upscale_result', { id, times: 2, credits: 2 })).toMatchObject({ done: false })
  expect(core.approvals().at(-1)).toMatchObject({ runs: [{ action: 'upscale_result', name: 'me', credits: 2 }] })
  await finish('Anna')
})

it('goes to Higgsfield like any other Run: what it made itself by the id of its Job, and nobody hears what is left on the account', async () => {
  const { cli, film, agent: enterAs, core, sent } = await withCli()
  await core.refreshModels()
  const agent = await enterAs()
  await copyFile(join(import.meta.dirname, '..', 'media', 'clip.mp4'), join(cli.files, 'clip.mp4'))
  await cli.answer('generate get', jobIs('completed', 'https://example.com/clip.mp4'))
  const scene = await film.add('video', 'Scene', 'a tram in the rain', 'kling3_0')
  await film.generate(scene, 10)
  await expect.poll(async () => (await film.board()).results.length).toBe(1)
  const { id } = (await film.board()).results[0]!
  const [job] = (await core.snapshot()).rows.jobs.flatMap(({ higgsfieldId }) => higgsfieldId ?? [])

  await cli.answer('generate cost topaz_video', noEstimate)
  await cli.answer('generate cost bytedance_video_upscale', { json: { credits: 8.83 } })
  // The video has 160 × 90 pixels and 25 frames a second.
  expect(await agent.read('read_result_price', { resultId: id, action: 'upscale_result', times: 4 }))
    .toMatchObject({ model: { id: 'bytedance_video_upscale' }, sizes: [{ makes: '1080p' }, { makes: '1080p' }], credits: 8.83 })
  const upscale = () => agent.read<Asked>('upscale_result', { id, times: 4, credits: 8.83 })
  await cli.answer('workspace list', { json: [{ id: job, name: 'Studio Fox', plan_type: 'team', credits: 3, is_selected: true, user_role: 'owner' }] })
  expect(await agent.refused('upscale_result', { id, times: 4, credits: 8.83 }))
    .toBe('Upscaling "Scene" takes 8.83 credits, but the user has fewer left for it. Nothing was sent.')
  await cli.answer('workspace list', null)
  const { approval } = await upscale()
  expect(await sent()).toBe(1)
  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  await expect.poll(async () => (await film.board()).results.length).toBe(2)
  const made = (await cli.calls('generate create')).at(-1)!.slice(2).join(' ')
  expect(made).toBe(`bytedance_video_upscale --fps 25 --model_version standard --preset common --resolution 1080p --video_references ${job} --json`)
  expect(await cli.calls('upload')).toEqual([])
})
