import { expect, it } from 'vitest'
import { accepted, newDataFolder, openTestCore, refused } from './helper'

const names = async (core: Awaited<ReturnType<typeof openTestCore>>) =>
  (await core.snapshot()).rows.modelGroups.map((group) => group.name)
const DEFAULTS = ['Image gens', 'Anime image gens', 'Video gens', 'Music and voice', '3D']

it('starts with the default groups', async () => {
  expect(await names(await openTestCore())).toEqual(DEFAULTS)
})

it('keeps created, changed and deleted groups after opening again', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const { id } = await accepted<{ id: string }>(core, 'create_model_group', { name: 'Clips' })
  await accepted(core, 'change_model_group', { id, name: 'Anime clips', modelIds: ['kling3_0', 'veo3_1'], aspectRatio: '9:16' })
  await accepted(core, 'delete_model_group', { id: 'sound' })
  await core.close()

  const { rows } = await (await openTestCore(folder)).snapshot()
  expect(rows.modelGroups.map((group) => group.name)).toEqual(['Image gens', 'Anime image gens', 'Video gens', '3D', 'Anime clips'])
  expect(rows.modelGroups.at(-1)).toMatchObject({ id, name: 'Anime clips', modelIds: ['kling3_0', 'veo3_1'], aspectRatio: '9:16' })
})

it('does not bring back default groups the user deleted', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  for (const id of ['images', 'anime', 'videos', 'sound', '3d']) await accepted(core, 'delete_model_group', { id })
  await core.close()
  expect(await names(await openTestCore(folder))).toEqual([])
})

it('changes only what it was asked to change', async () => {
  const core = await openTestCore()
  await accepted(core, 'change_model_group', { id: 'anime', aspectRatio: null })
  expect((await core.snapshot()).rows.modelGroups[1]).toMatchObject({ name: 'Anime image gens', modelIds: [], aspectRatio: null })
})

it('refuses what is not possible with a sentence, and changes nothing', async () => {
  const core = await openTestCore()
  const before = await core.snapshot()
  const cases: [string, unknown, string][] = [
    ['create_model_group', { name: '  ' }, 'A Model group needs a name.'],
    ['create_model_group', { name: 'Clips', aspectRatio: 'wide' }, 'Write the format as width and height, such as 16:9.'],
    ['create_model_group', { name: 'Clips', modelIds: ['veo3_1', 'veo3_1'] }, 'A Model can be in a group only once.'],
    ['create_model_group', { name: 'Clips', colour: 'red' }, '"colour" is not something this Action knows.'],
    ['create_model_group', 'Clips', 'The input must be a set of named values.'],
    ['change_model_group', { name: 'Clips' }, '"id" is missing.'],
    ['change_model_group', { id: 'anime', modelIds: 'veo3_1' }, '"modelIds" must be a list.'],
    ['change_model_group', { id: 'anime', modelIds: [7] }, '"modelIds.0" must be text.'],
    ['change_model_group', { id: 'anime' }, 'Say what to change: the name, the Models or the format.'],
    ['change_model_group', { id: 'gone', name: 'Clips' }, 'This Model group no longer exists.'],
    ['delete_model_group', { id: 'gone' }, 'This Model group no longer exists.'],
    ['paint_the_house', {}, 'There is no Action called "paint_the_house".'],
  ]
  for (const [action, input, sentence] of cases) expect.soft(await refused(core, action, input), `${action} ${JSON.stringify(input)}`).toBe(sentence)
  expect(await core.snapshot()).toEqual(before)
  expect(await core.activity()).toEqual([])
})
