import { rm } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { Refusal } from '../../src/core'
import { soundFile, videoFile } from '../core/helper'
import { enter, openTestServer, sharedCore, startIn, type FORMS } from './helper'

const shared = sharedCore()

/** What the app draws: here only bytes that can be told apart, in place of a picture. */
const drawn = Buffer.from([1, 2, 254, 255])

it.each<keyof typeof FORMS>(['2026-07-28', '2025-06-18'])('shows a picture as an image of a size an Agent can use, with nothing beside it, to one that speaks %s', async (form) => {
  const { core, film } = await startIn(shared(), `Looking ${form}`)
  const asked: unknown[] = []
  const server = await openTestServer(core, { drawPicture: async (...what) => { asked.push(what); return { content: drawn, mimeType: 'image/webp' } } })
  const { client } = await enter(server, (await server.connect('Codex')).secret, form)
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const portrait = await film.picture(anna, 'portrait.png')
  const answer = await client.callTool({ name: 'look_at_result', arguments: { id: portrait } })
  expect(answer.content).toEqual([{ type: 'image', data: drawn.toString('base64'), mimeType: 'image/webp' }])
  // Codex would drop the picture.
  expect(answer.structuredContent).toBeUndefined()
  expect(asked).toEqual([[portrait, 1568]])
})

it('says why it cannot show a Result', async () => {
  const { core, film } = await startIn(shared(), 'Not shown')
  const server = await openTestServer(core, { drawPicture: () => Promise.reject(new Refusal('This picture cannot be read.')) })
  const agent = await enter(server, (await server.connect('Codex')).secret)
  const [anna, take] = [await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5'), await film.add('video', 'Take')]
  const portrait = await film.picture(anna, 'portrait.png')
  const refused = (id: string) => agent.refused('look_at_result', { id })
  expect(await refused(portrait)).toBe('This picture cannot be read.')
  await rm((await core.fileOf(portrait))!)
  expect(await refused(portrait)).toBe('The file of this Result is missing from the folder of its Project. Ask the user to put it back.')
  const { id: video } = await film.act('add_file', { nodeId: take, path: await videoFile('clip.mp4') })
  expect(await refused(video)).toBe('This Result is a video, and HiggsFlow can show Agents only pictures so far.')
  const { id: sound } = await film.act('add_file', { nodeId: await film.add('audio', 'Steps'), path: await soundFile('steps.m4a') })
  expect(await refused(sound)).toBe('This Result is a sound, and HiggsFlow can show Agents only pictures so far.')
  expect(await refused('gone')).toBe('This Result no longer exists.')
})
