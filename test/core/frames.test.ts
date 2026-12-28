import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Refusal, type Pictures } from '../../src/core'
import { accepted, AGENT, DRAWN, emptyFolder, newDataFolder, newProject, openTestCore, refused, testGenerator, testPictures, videoFile } from './helper'

/** A Project with a video of the user's own on a Node. */
async function withVideo(options: Parameters<typeof openTestCore>[1] = {}) {
  const [folder, filesFolder] = [await newDataFolder(), await emptyFolder()]
  const open = () => openTestCore(folder, { filesFolder, ...options })
  const core = await open()
  const film = await newProject(core)
  const take = await film.add('video', 'Take')
  const video = await film.act('add_file', { nodeId: take, path: await videoFile('rain.mp4') })
  return { open, core, film, video: video.id, inFolder: () => readdir(join(filesFolder, 'Film')) }
}

it('saves the frame of a video as a picture that remembers where it is from and can be used like any other', async () => {
  const { asked, pictures } = testPictures()
  const { open, core, film, video } = await withVideo({ pictures })
  const saved = await film.act('save_frame', { resultId: video, moment: 2.05 })
  expect(asked).toEqual([{ resultId: video, moments: [2.05] }])
  expect(saved).toEqual({ id: expect.any(String), moment: 2.04 })

  await core.close()
  const again = await open()
  expect((await film.board(again)).results[1]).toMatchObject({
    id: saved.id, nodeId: '', kind: 'image', status: 'kept', origin: 'file', name: 'rain frame', file: 'rain frame.png', credits: 0, practice: false,
    cameFrom: { resultId: video, moment: 2.04 },
  })
  expect(await readFile((await again.fileOf(saved.id))!)).toEqual(DRAWN)

  const scene = await accepted<{ id: string }>(again, 'add_node', { projectId: film.id, kind: 'video', x: 0, y: 0 })
  await accepted(again, 'put_in_port', { nodeId: scene.id, resultId: saved.id, port: 'start_image' })
  const { resultId: copy } = await accepted<{ resultId: string }>(again, 'put_result_on_board', { id: saved.id, x: 0, y: 0 })
  const { nodes, results } = await film.board(again)
  expect(nodes[1]!.attached).toEqual({ start_image: [saved.id] })
  expect(results.find(({ id }) => id === copy)).toMatchObject({ kind: 'image', status: 'kept', cameFrom: { resultId: video, moment: 2.04 } })
})

it('saves the last frame when no moment is given, also of a generated video, and lets others go on meanwhile', async () => {
  const fake = testGenerator()
  const { asked, pictures } = testPictures()
  let draw = () => {}
  const slow: Pictures = {
    ...pictures,
    async ofVideo(...wanted) {
      await new Promise<void>((resolve) => { draw = resolve })
      return pictures.ofVideo(...wanted)
    },
  }
  const { core, film } = await withVideo({ generator: fake.generator, pictures: slow })
  const scene = await film.add('video', 'Scene 1.5', 'she turns', 'kling3_0')
  await film.generate(scene)
  await fake.finish('Scene 1.5', 'x', 'video/mp4')
  await expect.poll(async () => (await film.board()).results.length).toBe(2)
  const clip = (await film.board()).results[1]!

  const saving = accepted<{ moment: number }>(core, 'save_frame', { resultId: clip.id }, AGENT)
  await expect.poll(() => draw.length).toBe(1)
  await film.act('rename_node', { id: scene, name: 'Scene 2' })
  expect((await film.board()).results).toHaveLength(2)
  draw()
  expect((await saving).moment).toBe(5.96)
  expect(asked).toEqual([{ resultId: clip.id, moments: [Infinity] }])
  expect((await film.board()).results[2]).toMatchObject({ name: 'Scene 1.5 frame', cameFrom: { resultId: clip.id, moment: 5.96 }, credits: 0 })
  expect((await core.activity(1))[0]).toMatchObject({ actions: ['save_frame'], summary: 'save a frame of Scene 1.5', actor: AGENT })
})

it('saves no frame of what is no video, is missing or cannot be played, and leaves nothing behind', async () => {
  const pictures: Pictures = { ...testPictures().pictures, ofVideo: () => Promise.reject(new Refusal('This Mac cannot play "rain.mp4", so it gives no frames.')) }
  const fake = testGenerator()
  const { core, film, video, inFolder } = await withVideo({ pictures, generator: fake.generator })
  const portrait = await film.picture(await film.add('image', 'Anna'), 'portrait.png')
  const scene = await film.add('video', 'Scene', 'x', 'kling3_0')
  await film.generate(scene)
  await fake.finish('Scene')
  await expect.poll(async () => (await film.board()).results.length).toBe(3)
  const placeholder = (await film.board()).results[2]!.id
  const before = [await core.snapshot(), await inFolder()]
  expect(await refused(core, 'save_frame', { resultId: video })).toBe('This Mac cannot play "rain.mp4", so it gives no frames.')
  expect(await refused(core, 'save_frame', { resultId: portrait })).toBe('"portrait.png" is not a video.')
  expect(await refused(core, 'save_frame', { resultId: placeholder })).toBe('"Scene" is only a placeholder for a video, so it gives no frames.')
  expect(await refused(core, 'save_frame', { resultId: 'gone' })).toBe('This Result no longer exists.')
  expect(await refused(core, 'save_frame', { resultId: video, moment: -1 })).toBe('"moment" is not allowed to have this value.')
  expect([await core.snapshot(), await inFolder()]).toEqual(before)
  await rm((await core.fileOf(video))!)
  expect(await refused(core, 'save_frame', { resultId: video })).toBe(
    'The file "Take.mp4" is missing from the folder of this Project. Put it back and try again.',
  )
})
