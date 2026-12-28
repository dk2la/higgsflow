import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Unclear } from '../../src/core'
import { generatingSince } from '../../src/shared/runs'
import { recordedModel } from '../standIn'
import { emptyFolder, newDataFolder, openTestCore, pictureFile, refused, testGenerator, USER, videoFile } from './helper'
import { filmWithAnna } from './portrait'
import { undo } from './undoing'
import { jobsOf, slowUpload } from './uploads'

it('makes a new Result beside the original, which remembers where it came from', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  await at.project.act('remove_background', { id: portrait.id, credits: 1 })
  // Higgsfield has the file already: it made it.
  await at.fake.finish('Anna', 'without its background')
  const [original, cut] = await at.arrived(2)
  expect(original).toEqual(portrait)
  expect(cut).toMatchObject({
    nodeId: at.anna, status: 'new', origin: 'generated', name: 'Anna', prompt: 'red coat', kind: 'image', credits: 1, practice: false,
    modelId: 'image_background_remover', modelName: recordedModel('image_background_remover').name,
    cameFrom: { resultId: portrait.id, action: 'remove_background' }, madeFrom: portrait.madeFrom, settings: { image_references: [portrait.id] },
  })
  expect(cut!.file).not.toBe(portrait.file)
  expect(at.fake.sent.at(-1)).toMatchObject({ model: { id: 'image_background_remover' }, settings: { image_references: [portrait.id] } })
  expect(at.fake.sentFiles.at(-1)).toEqual({ [portrait.id]: 'job-1' })
  expect(at.fake.uploaded).toEqual([])
  expect((await at.runs()).at(-1)).toMatchObject({ state: 'done', count: 1, resultId: portrait.id, nodeId: at.anna, budgetId: null })
})

it('upscales a video and removes its background, and keeps how many pictures it has in a second', async () => {
  const at = await filmWithAnna()
  const take = await at.project.add('video', 'Take')
  const { id } = await at.project.act('add_file', { nodeId: take, path: await videoFile('rain.mp4') })
  await at.project.act('upscale_result', { id, times: 4, credits: 2 })
  await at.project.act('remove_background', { id, credits: 1 })
  await vi.waitFor(() => expect(at.fake.sent).toHaveLength(2))
  const sent = Object.fromEntries(at.fake.sent.map(({ model, settings }) => [model.id, settings]))
  expect(sent).toMatchObject({
    bytedance_video_upscale: { video_references: [id], resolution: '1080p', fps: 25, model_version: 'standard' },
    video_background_remover: { video_references: [id] },
  })
  // Both wait for the same file, which goes up once.
  expect(at.fake.uploaded).toHaveLength(1)
  for (let count = 0; count < 2; count++) await at.fake.finish('rain')
  const results = await at.arrived(3)
  // One made of a file of the user's own has no inputs that could change. Only the name of a file has an ending.
  expect(results.slice(1)).toMatchObject(Array(2).fill({ nodeId: take, name: 'rain', madeFrom: null, cameFrom: { resultId: id }, status: 'new' }))
})

it('lets the Node generate meanwhile, and does the same only once at a time for a Result', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  const twice = await Promise.all([1, 2].map(() => at.core.run(USER, 'upscale_result', { id: portrait.id, times: 2, credits: 2 })))
  expect(twice.map(({ ok }) => ok).toSorted()).toEqual([false, true])
  expect(twice.find(({ ok }) => !ok)).toMatchObject({ reason: '"Anna" is already being upscaled.' })
  expect((await at.core.offer({ resultId: portrait.id, action: 'upscale_result', times: 4 })).price).toEqual({ unknown: '"Anna" is already being upscaled.' })
  // Something else can be done with it, and its Node is free.
  await at.project.act('remove_background', { id: portrait.id, credits: 1 })
  expect(await refused(at.core, 'remove_background', { id: portrait.id, credits: 1 })).toBe('The background of "Anna" is already being removed.')
  expect(generatingSince(await at.runs(), at.anna)).toBeNull()
  await at.project.generate(at.anna)
  expect(generatingSince(await at.runs(), at.anna)).not.toBeNull()
  // The other way round, too: the Node generates now.
  for (let count = 0; count < 3; count++) await at.fake.finish('Anna')
  await at.arrived(4)
  await at.project.act('upscale_result', { id: portrait.id, times: 2, credits: 2 })
})

it('uploads a file of the user only once somebody pressed, and does not send without it', async () => {
  const at = await filmWithAnna()
  const { id } = await at.project.act('add_file', { nodeId: at.anna, path: await pictureFile('me.png') })
  const ends = slowUpload(at.fake)
  await at.core.offer({ resultId: id, action: 'remove_background' })
  expect(at.fake.uploaded).toEqual([])
  await at.project.act('remove_background', { id, credits: 1 })
  await vi.waitFor(async () => expect((await jobsOf(at.core)).map(({ state }) => state)).toEqual(['uploading']))
  expect(at.fake.sent).toEqual([])
  await vi.waitFor(() => expect(ends).toHaveLength(1))
  ends[0]!('upload-1')
  await vi.waitFor(() => expect(at.fake.sentFiles).toEqual([{ [id]: 'upload-1' }]))
})

it('goes on after a restart, without sending or paying twice', async () => {
  const folder = await newDataFolder()
  const first = await filmWithAnna({ folder })
  const portrait = await first.portrait()
  await first.project.act('remove_background', { id: portrait.id, credits: 1 })
  await vi.waitFor(async () => expect((await jobsOf(first.core)).at(-1)).toMatchObject({ state: 'accepted', higgsfieldId: 'job-2' }))
  await first.core.close()
  const again = testGenerator()
  const core = await openTestCore(folder, { generator: again.generator })
  await again.finish('Anna', 'without its background')
  await vi.waitFor(async () => expect((await core.snapshot()).rows.results.at(-1)).toMatchObject({ cameFrom: { resultId: portrait.id }, madeFrom: portrait.madeFrom, credits: 1 }))
  expect(again.sent).toEqual([])
  expect(again.followed).toEqual([{ job: 'job-2', name: 'Anna' }])
})

it('brings it into the Trash if the Node was deleted meanwhile, and as an Asset if there never was one', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  // A picture that was put into a Port belongs to no Node, and neither does what is made of it.
  const { id: inPort } = await at.project.act('add_file', { nodeId: at.anna, path: await pictureFile('me.png'), port: 'image_references' })
  await at.project.act('remove_background', { id: inPort, credits: 1 })
  await at.fake.finish('me')
  expect((await at.arrived(3)).at(-1)).toMatchObject({ nodeId: '', status: 'kept', name: 'me', cameFrom: { resultId: inPort } })
  await at.project.act('remove_background', { id: portrait.id, credits: 1 })
  await at.project.act('delete_nodes', { ids: [at.anna] })
  await at.fake.finish('Anna')
  expect((await at.arrived(4)).at(-1)).toMatchObject({ nodeId: at.anna, status: 'trashed' })
  // The Node of this one is gone already. In the Trash nobody would look for it.
  await at.project.act('restore_result', { id: portrait.id })
  await at.project.act('remove_background', { id: portrait.id, credits: 1 })
  await at.fake.finish('Anna')
  expect((await at.arrived(5)).at(-1)).toMatchObject({ nodeId: '', status: 'kept', cameFrom: { resultId: portrait.id } })
})

it('keeps undo from taking away the original, which alone can say what became of the Run', async () => {
  const at = await filmWithAnna()
  const { id } = await at.project.act('add_file', { nodeId: at.anna, path: await pictureFile('me.png'), port: 'image_references' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  at.fake.answers.send = () => Promise.reject(new Unclear('The connection was lost.'))
  await at.project.act('remove_background', { id, credits: 1 })
  await vi.waitFor(async () => expect((await jobsOf(at.core)).map(({ state }) => state)).toEqual(['unclear']))
  expect(await at.core.undo(USER, at.project.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/later change/) })
  expect((await at.results()).map(({ name }) => name)).toEqual(['me.png'])
  // Without such a Run it is undone, as ever.
  const { id: other } = await at.project.act('add_file', { nodeId: at.anna, path: await pictureFile('fox.png') })
  await undo(at.core, at.project.id)
  expect((await at.results()).map((result) => result.id)).not.toContain(other)
})

it('keeps where it came from in a Project file, with the Run it belongs to', async () => {
  const at = await filmWithAnna()
  const portrait = await at.portrait()
  await at.project.act('remove_background', { id: portrait.id, credits: 1 })
  await at.fake.finish('Anna')
  await at.arrived(2)
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await at.project.act('export_project', { id: at.project.id, path })
  const { id } = await at.project.act('import_project', { path })
  const { rows } = await at.core.snapshot()
  const [original, cut] = rows.results.filter(({ projectId }) => projectId === id)
  expect(original!.id).not.toBe(portrait.id)
  expect(cut).toMatchObject({ cameFrom: { resultId: original!.id }, madeFrom: original!.madeFrom, settings: { image_references: [original!.id] } })
  expect(rows.runs.filter(({ projectId }) => projectId === id).map(({ resultId }) => resultId)).toEqual([null, original!.id])
})
