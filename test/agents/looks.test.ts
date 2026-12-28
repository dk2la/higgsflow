import { rm } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { MOST_BYTES } from '../../src/agents/size'
import { Refusal } from '../../src/core'
import type { FramesToSee, Looks, Picture } from '../../src/shared/looks'
import { GLB, pictureFile, soundFile, testGenerator, videoFile } from '../core/helper'
import { asPractice } from '../core/projectFileParts'
import { recordedModel } from '../standIn'
import { enter, openTestServer, sharedCore, showing, startIn, type FORMS } from './helper'

const { generator, finish } = testGenerator()
const shared = sharedCore({
  generator,
  models: { list: async () => [], get: async (id) => recordedModel(id) },
  voices: async () => [{ id: 'v-birch', name: 'Birch', type: 'preset', example: null }],
})

/** What the app draws: here only bytes that can be told apart, in place of a picture. */
const drawn = (...bytes: number[]): Picture => ({ content: Buffer.from(bytes), mimeType: 'image/webp' })
const shown = (...bytes: number[]) => ({ type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType: 'image/webp' })

/** The Result on a Node that has one. */
const resultOf = async (film: Film, nodeId: string) => (await film.board()).results.find((result) => result.nodeId === nodeId)

type Film = Awaited<ReturnType<typeof startIn>>['film']
type Agent = Awaited<ReturnType<typeof startIn>>['agent']
/** What an Agent gets, with its texts as what they say. */
async function look(agent: Agent, input: Record<string, unknown>) {
  const { content, isError } = await agent.client.callTool({ name: 'look_at_result', arguments: input })
  if (isError) throw new Error(JSON.stringify(content))
  return content.map((block) => (block.type === 'text' ? JSON.parse(block.text) as unknown : block))
}

it.each<keyof typeof FORMS>(['2026-07-28', '2025-06-18'])('shows a picture as an image of a size an Agent can use, with nothing beside it, to one that speaks %s', async (form) => {
  const { core, film } = await startIn(shared(), `Looking ${form}`)
  const asked: unknown[] = []
  const server = await openTestServer(core, { looks: showing({ picture: async ({ id }, longest) => { asked.push([id, longest]); return drawn(1, 2, 254, 255) } }) })
  const { client } = await enter(server, (await server.connect('Codex')).secret, form)
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const portrait = await film.picture(anna, 'portrait.png')
  const answer = await client.callTool({ name: 'look_at_result', arguments: { id: portrait } })
  expect(answer.content).toEqual([shown(1, 2, 254, 255)])
  // Codex would drop the picture.
  expect(answer.structuredContent).toBeUndefined()
  expect(asked).toEqual([[portrait, 1568]])
})

it('shows a few small frames of a video, each with its moment, and closer ones of a part or of one moment', async () => {
  const asked: { frames: FramesToSee; longest: number }[] = []
  const video: Looks['video'] = async (_result, frames, longest) => {
    asked.push({ frames, longest })
    const moments = frames.most === 1 ? [frames.from] : [0, 2.6400004, 5.96]
    return { length: 6.0000001, hasSound: true, frames: moments.map((moment, index) => ({ ...drawn(index), moment })) }
  }
  const { film, agent } = await startIn(shared(), 'Video', { looks: showing({ video }) })
  const { id } = await film.act('add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('clip.mp4') })
  expect(await look(agent, { id })).toEqual([
    { length: 6, sound: true }, { moment: 0 }, shown(0), { moment: 2.64 }, shown(1), { moment: 5.96 }, shown(2),
  ])
  await look(agent, { id, from: 1, to: 2.5 })
  await look(agent, { id, from: 4 })
  expect(await look(agent, { id, moment: 3.2 })).toEqual([{ length: 6, sound: true }, { moment: 3.2 }, shown(0)])
  expect(asked).toEqual([
    { frames: { from: 0, to: null, most: 6 }, longest: 640 },
    { frames: { from: 1, to: 2.5, most: 6 }, longest: 640 },
    { frames: { from: 4, to: null, most: 6 }, longest: 640 },
    // Alone it may take as much as a picture.
    { frames: { from: 3.2, to: 3.2, most: 1 }, longest: 1568 },
  ])
  expect(await agent.refused('look_at_result', { id, from: 3, to: 3 })).toBe('Give a "to" that comes after "from".')
  expect(await agent.refused('look_at_result', { id, from: 3, moment: 4 })).toBe('Give either "moment", or "from" and "to".')
})

it('shows a 3D model from four sides, or from the one that is asked for', async () => {
  const asked: unknown[] = []
  const model3d: Looks['model3d'] = async (_result, views, size) => {
    asked.push({ views, size })
    return { faces: 12, isIncomplete: false, pictures: views.map((_, index) => drawn(index)) }
  }
  const { film, agent } = await startIn(shared(), '3D', { looks: showing({ model3d }) })
  const { id } = await film.act('add_file', { nodeId: await film.add('3d', 'Fox'), path: await pictureFile('fox.glb', GLB) })
  expect(await look(agent, { id })).toEqual([
    { faces: 12 }, { side: 'front', turn: 0, tilt: 15 }, shown(0), { side: 'left', turn: 90, tilt: 15 }, shown(1),
    { side: 'back', turn: 180, tilt: 15 }, shown(2), { side: 'right', turn: 270, tilt: 15 }, shown(3),
  ])
  const from = (turn: number, tilt = 15) => ({ turn, tilt, zoom: 1, centre: [0, 0, 0], colours: true })
  expect(await look(agent, { id, view: { turn: 45, tilt: 60, colours: false } })).toEqual([{ faces: 12 }, { ...from(45, 60), colours: false }, shown(0)])
  expect(asked).toEqual([
    { views: [from(0), from(90), from(180), from(270)], size: { width: 512, height: 512 } },
    { views: [{ ...from(45, 60), colours: false }], size: { width: 1024, height: 1024 } },
  ])
})

it('says of a 3D model that it names files that are not there', async () => {
  const model3d: Looks['model3d'] = async (_result, views) => ({ faces: 2, isIncomplete: true, pictures: views.map(() => drawn(0)) })
  const { film, agent } = await startIn(shared(), 'Incomplete', { looks: showing({ model3d }) })
  const { id } = await film.act('add_file', { nodeId: await film.add('3d', 'Fox'), path: await pictureFile('fox.glb', GLB) })
  const [facts] = await look(agent, { id })
  expect(facts).toEqual({ faces: 2, incomplete: 'Some files the model names did not come with it, so it may look different from what was meant.' })
})

it('tells the length of a sound, the text it was made from and who speaks it', async () => {
  const { film, agent } = await startIn(shared(), 'Sounds', { looks: showing({ sound: async () => 2.7182818 }) })
  const make = async (name: string, text: string, model: string, set: (id: string) => Promise<unknown>) => {
    const id = await film.add('audio', name, text, model)
    await set(id)
    await film.generate(id)
    await finish(name, 'sound', 'audio/mpeg')
    await expect.poll(() => resultOf(film, id)).toBeTruthy()
    return (await resultOf(film, id))!.id
  }
  await shared().refreshVoices()
  const line = await make('Line', 'Hold the "door"!', 'qwen_audio_tts', (id) => film.act('choose_voice', { id, voiceId: 'v-birch' }))
  expect(await look(agent, { id: line })).toEqual([{ length: 2.718, text: 'Hold the "door"!', voice: 'Birch' }])

  // A Model with voices of its own has them as a setting.
  const own = await make('Own', 'Run!', 'inworld_text_to_speech', (id) => film.act('change_setting', { id, name: 'voice', value: 'Darlene (en)' }))
  expect(await look(agent, { id: own })).toEqual([{ length: 2.718, text: 'Run!', voice: 'Darlene (en)' }])

  const { id: steps } = await film.act('add_file', { nodeId: await film.add('audio', 'Steps'), path: await soundFile('steps.m4a') })
  expect(await look(agent, { id: steps })).toEqual([{ length: 2.718 }])
})

it('gives a very long text of a sound in parts, without opening the sound again', async () => {
  let opened = 0
  const { film, agent } = await startIn(shared(), 'Long', { looks: showing({ sound: async () => ++opened }) })
  const text = 'Ж🎬"'.repeat(12_000)
  const node = await film.add('audio', 'Story', text, 'sonilo_music')
  await film.act('change_setting', { id: node, name: 'duration', value: 30 })
  await film.generate(node)
  await finish('Story', 'sound', 'audio/mpeg')
  await expect.poll(() => resultOf(film, node)).toBeTruthy()
  const { id } = (await resultOf(film, node))!
  let all = ''
  for (let textFrom: number | undefined; ;) {
    const { text: answer } = await agent.textOf('look_at_result', { id, textFrom })
    expect(Buffer.byteLength(answer)).toBeLessThan(MOST_BYTES)
    const { text: part, moreText } = JSON.parse(answer) as { text: string; moreText?: string }
    all += part
    if (!moreText) break
    textFrom = Number(/textFrom (\d+)\.$/.exec(moreText)![1])
  }
  expect(all).toBe(text)
  expect(opened).toBe(1)
})

it('says why it cannot show a Result, and leaves no trace of having looked', async () => {
  const looks = showing({
    picture: () => Promise.reject(new Refusal('This picture cannot be read.')),
    video: async () => ({ length: 1, hasSound: false, frames: [] }),
  })
  const { core, film, agent } = await startIn(shared(), 'Not shown', { looks })
  const portrait = await film.picture(await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5'), 'portrait.png')
  const add = async (kind: 'video' | 'audio' | '3d', path: string) => (await film.act('add_file', { nodeId: await film.add(kind, kind), path })).id
  const video = await add('video', await videoFile('clip.mp4'))
  const sound = await add('audio', await soundFile('steps.m4a'))
  const fox = await film.add('3d', 'Fox', 'a fox', 'tripo_3d')
  await film.generate(fox)
  await finish('Fox', [{ name: 'fox.gltf', src: 'data:model/gltf+json,{}' }, { name: 'fur.png', src: 'data:image/png,fur' }])
  await expect.poll(async () => (await resultOf(film, fox))?.parts.length).toBe(1)
  const model = (await resultOf(film, fox))!.id
  const refused = (id: string, more = {}) => agent.refused('look_at_result', { id, ...more })
  const before = await core.snapshot()

  expect(await refused(portrait)).toBe('This picture cannot be read.')
  expect(await refused(portrait, { moment: 1 })).toBe('"moment" is only for a video, and this Result is a picture.')
  expect(await refused(sound, { view: {} })).toBe('"view" is only for a 3D model, and this Result is a sound.')
  expect(await refused(video, { textFrom: 0 })).toBe('"textFrom" is only for a sound, and this Result is a video.')
  expect(await refused('gone')).toBe('This Result no longer exists.')
  await look(agent, { id: video })
  expect(await core.snapshot()).toEqual(before)

  for (const id of [portrait, video, sound]) {
    await rm((await core.fileOf(id))!)
    expect(await refused(id)).toBe('The file of this Result is missing from the folder of its Project. Ask the user to put it back.')
  }
  await rm((await core.fileOf(model, 'fur.png'))!)
  expect(await refused(model)).toBe('Some files of this Result are missing from the folder of its Project. Ask the user to put them back.')
})

it('says of what stands for a 3D model that there is none', async () => {
  const { core, film, agent } = await startIn(shared(), 'Practice')
  await film.generate(await film.add('3d', 'Fox', 'a fox', 'tripo_3d'))
  await finish('Fox', 'o Cube', 'model/obj')
  await expect.poll(() => film.results()).toHaveLength(1)
  const [fox] = (await (await asPractice(core, film)).board()).results
  expect(await agent.refused('look_at_result', { id: fox!.id })).toBe('This Result only stands for a 3D model. It was made for practice, so there is nothing to see.')
})

it('ends a look when the Agent has gone, and when the user stops it', async () => {
  let signal: AbortSignal | undefined
  const { core, film } = await startIn(shared(), 'Gone')
  const server = await openTestServer(core, { looks: (given) => {
    signal = given
    return { ...showing({})(), video: () => new Promise(() => {}) }
  } })
  const agent = await enter(server, (await server.connect('Impatient')).secret)
  const { id } = await film.act('add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('clip.mp4') })
  const gone = new AbortController()
  const looking = agent.client.callTool({ name: 'look_at_result', arguments: { id } }, { signal: gone.signal })
  await expect.poll(() => signal?.aborted).toBe(false)
  gone.abort()
  await expect(looking).rejects.toThrow()
  await expect.poll(() => signal?.aborted).toBe(true)

  signal = undefined
  const refused = agent.refused('look_at_result', { id })
  await expect.poll(() => signal?.aborted).toBe(false)
  await server.stop('Impatient')
  expect(await refused).toMatch(/stopped/)
  expect(signal!.aborted).toBe(true)
})
