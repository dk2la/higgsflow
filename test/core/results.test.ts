import { dirname } from 'node:path'
import { expect, it } from 'vitest'
import { accepted, newDataFolder, newProject, NOON, openTestCore, pictureFile, refused, soundFile, videoFile } from './helper'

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

it('puts a video of the user into a Port, or on a Video Node', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [take, scene] = [await film.add('video', 'Take'), await film.add('video', 'Scene', '', 'seedance_2_0')]
  const { id } = await film.act('add_file', { nodeId: scene, path: await videoFile('dance.mp4'), port: 'video_references' })
  await film.act('add_file', { nodeId: take, path: await videoFile('rain.mp4') })
  expect((await film.board()).results).toMatchObject([
    { id, name: 'dance.mp4', nodeId: '', kind: 'video', status: 'kept', file: 'dance.mp4' },
    { name: 'rain.mp4', nodeId: take, kind: 'video', status: 'kept', file: 'Take.mp4' },
  ])
  expect((await film.node(scene)).attached).toEqual({ video_references: [id] })
  expect((await core.activity(1))[0]).toMatchObject({ actions: ['add_file'], summary: 'add rain.mp4 to Take' })
})

it('puts a sound of the user into a Port, or on an Audio Node', async () => {
  const film = await newProject(await openTestCore())
  const [voice, scene] = [await film.add('audio', 'Voice'), await film.add('video', 'Scene', '', 'seedance_2_0')]
  const { id } = await film.act('add_file', { nodeId: scene, path: await soundFile('line.m4a'), port: 'audio_references' })
  await film.act('add_file', { nodeId: voice, path: await soundFile('hum.m4a') })
  expect((await film.board()).results).toMatchObject([
    { id, name: 'line.m4a', nodeId: '', kind: 'audio', status: 'kept', file: 'line.m4a' },
    { name: 'hum.m4a', nodeId: voice, kind: 'audio', status: 'kept', file: 'Voice.m4a' },
  ])
  expect((await film.node(scene)).attached).toEqual({ audio_references: [id] })
})

it('refuses a file that is no picture, video or sound, and one where it does not belong', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [anna, scene] = [await film.add('image', 'Anna'), await film.add('video', 'Scene')]
  const picture = await pictureFile('a.png')
  const add = (more: object) => refused(core, 'add_file', { nodeId: scene, path: picture, port: 'start_image', ...more })
  expect(await add({ path: 'https://example.com/a.png' })).toBe('Give the full path of the file, starting with "/".')
  expect(await add({ path: '/nowhere/a.png' })).toBe('"a.png" could not be read.')
  expect(await add({ path: dirname(picture) })).toMatch(/could not be read\.$/)
  // The last one is a video in the same kind of file as a sound.
  for (const content of ['no picture', `OggS\0\x02${'\0'.repeat(20)}\x01\x2a\x80theora`]) {
    expect(await add({ path: await pictureFile('notes.png', Buffer.from(content, 'latin1')) })).toBe('"notes.png" is not a picture, video, sound or 3D model this app can open.')
  }
  expect(await add({ port: undefined })).toBe('"Scene" cannot hold a picture. Add it to an Image Node or put it into a Port.')
  expect(await add({ nodeId: anna, port: undefined, path: await videoFile('b.mp4') })).toBe('"Anna" cannot hold a video. Add it to a Video Node or put it into a Port.')
  expect(await add({ port: undefined, path: await soundFile('c.m4a') })).toBe('"Scene" cannot hold a sound. Add it to an Audio Node or put it into a Port.')
  expect(await add({ port: 'video_references' })).toBe('"video references" takes Video, and "a.png" is Image.')
  expect(await add({ path: await videoFile('b.mp4') })).toBe('"first frame" takes Image, and "b.mp4" is Video.')
  expect(await film.results()).toEqual([])
})
