import { dirname } from 'node:path'
import { expect, it } from 'vitest'
import { accepted, newDataFolder, newProject, NOON, openTestCore, pictureFile, refused } from './helper'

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
  expect(results.map((result) => result.file)).toEqual(['Anna.png', 'frame.png'])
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
  expect(await core.fileOf(made.resultId)).toBe(await core.fileOf(id))
})

it('refuses a file that is no picture, and a picture where none belongs', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  const picture = await pictureFile('a.png')
  const add = (more: object) => refused(core, 'add_picture', { nodeId: scene, path: picture, port: 'start_image', ...more })
  expect(await add({ path: 'https://example.com/a.png' })).toBe('Give the full path of the file, starting with "/".')
  expect(await add({ path: '/nowhere/a.png' })).toBe('"a.png" could not be read.')
  expect(await add({ path: dirname(picture) })).toMatch(/could not be read\.$/)
  expect(await add({ path: await pictureFile('notes.png', Buffer.from('no picture')) })).toBe('"notes.png" is not a picture this app can open.')
  expect(await add({ port: undefined })).toBe('"Scene" cannot hold a picture. Add it to an Image Node or put it into a Port.')
  expect(await add({ port: 'video_references' })).toBe('"video references" takes Video, and "a.png" is Image.')
  expect(await film.results()).toEqual([])
})
