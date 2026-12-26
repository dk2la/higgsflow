import { expect, it } from 'vitest'
import { accepted, newDataFolder, newProject, NOON, openTestCore, refused } from './helper'

it('keeps the pictures the user adds, with their files\' names', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const scene = await film.add('video', 'Scene')
  await film.picture(anna, 'portrait.png')
  const frame = await film.picture(scene, 'frame.png', 'start_image')
  await core.close()

  const again = await openTestCore(folder)
  const { nodes, results } = await film.board(again)
  expect(results).toMatchObject([
    { name: 'portrait.png', nodeId: anna, kind: 'image', status: 'kept', origin: 'file', credits: 0, createdAt: NOON },
    { name: 'frame.png', nodeId: '', status: 'kept' },
  ])
  expect(nodes[1]!.attached).toEqual({ start_image: [frame] })
  expect(await again.picture(results[0]!.pictureId!)).toBe('data:image/png,portrait.png')
  expect(await again.picture('gone')).toBeNull()
})

it('does not put pictures into the Activity', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  await film.act('trash_result', { id: await film.picture(await film.add('image', 'Anna'), 'portrait.png') })
  expect(JSON.stringify(await core.activity())).not.toContain('data:')
})

it('keeps, trashes and restores a Result', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const id = await film.picture(await film.add('image', 'Anna'), 'portrait')
  for (const action of ['restore_result', 'keep_result', 'trash_result', 'restore_result'] as const) await film.act(action, { id })
  expect(await film.results()).toEqual(['portrait: new'])
  expect((await core.activity(4)).map((entry) => entry.summary)).toEqual([
    'restore portrait', 'trash portrait', 'keep portrait', 'stop keeping portrait',
  ])
  expect(await refused(core, 'keep_result', { id: 'gone' })).toBe('This Result no longer exists.')
})

it('leaves an Asset out of its Port while it is in the Trash, and puts it back when restored', async () => {
  const film = await newProject(await openTestCore())
  const scene = await film.add('video', 'Scene')
  const id = await film.picture(scene, 'pose.png', 'image_references')
  await film.act('trash_result', { id })
  await film.act('restore_result', { id })
  await film.act('keep_result', { id })
  expect((await film.node(scene)).attached).toEqual({ image_references: [id] })
})

it('puts a copy of a Result on the Board as an Asset in a Node of its own', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const id = await film.picture(await film.add('image', 'Anna'), 'portrait.png')
  await film.act('trash_result', { id })
  const made = await accepted<{ nodeId: string; resultId: string }>(core, 'put_result_on_board', { id, x: 5, y: 6 })
  const { nodes, results } = await film.board()
  expect(nodes[1]).toMatchObject({ id: made.nodeId, kind: 'image', name: 'portrait.png', modelId: 'gpt_image_2_5', x: 5, y: 6 })
  expect(results).toMatchObject([
    { id, status: 'trashed' }, { id: made.resultId, nodeId: made.nodeId, status: 'kept', origin: 'file', credits: 0 },
  ])
  expect(await core.picture(results[1]!.pictureId!)).toBe('data:image/png,portrait.png')
})

it('refuses a file that is no picture, and a picture where none belongs', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  const add = (more: object) => refused(core, 'add_picture', { nodeId: scene, name: 'a.png', src: 'data:image/png,a', ...more })
  expect(await add({ src: 'https://example.com/a.png', port: 'start_image' })).toBe('This is not a picture.')
  expect(await add({})).toBe('"Scene" cannot hold a picture. Add it to an Image Node or put it into a Port.')
  expect(await add({ port: 'video_references' })).toBe('"video references" takes Video, and "a.png" is Image.')
  expect(await film.results()).toEqual([])
})
