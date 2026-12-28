import { expect, it } from 'vitest'
import { MOST_BYTES } from '../../src/agents/size'
import { recordedModel } from '../standIn'
import { sharedCore, startIn } from './helper'

const voice = (id: string, name: string, type = 'preset') => ({ id, name, type, example: null })
const ALDER = voice('v-alder', 'Alder')
const BIRCH = voice('v-birch', 'Birch')
const ANNA = voice('v-anna', 'Anna, whispering', 'element')
/** What Higgsfield lists. `null` while it cannot be reached. */
let list: ReturnType<typeof voice>[] | null = [ALDER, BIRCH, ANNA]
const shared = sharedCore({
  models: { list: async () => [], get: async (id) => recordedModel(id) },
  voices: async () => {
    if (!list) throw new Error('No connection')
    return list
  },
})

interface Found { voices: { id: string; name: string }[]; more?: string }

it('lets an Agent find a voice by its name and choose it', async () => {
  const { film, agent } = await startIn(shared(), 'Choosing')
  const line = await film.add('audio', 'Line', 'Hold the door!', 'qwen_audio_tts')
  list = null
  expect(await agent.refused('search_voices')).toBe('The voices could not be read from Higgsfield. Try again later.')
  // Read again by itself: the user may just have cloned one.
  list = [ALDER, BIRCH, ANNA]
  expect(await agent.read('search_voices')).toEqual({ voices: [
    { id: 'v-alder', name: 'Alder' }, { id: 'v-birch', name: 'Birch' }, { id: 'v-anna', name: 'Anna, whispering', mine: true },
  ] })
  expect(await agent.read('search_voices', { words: ' WHISPER anna' })).toEqual({ voices: [{ id: 'v-anna', name: 'Anna, whispering', mine: true }] })
  expect(await agent.read('search_voices', { words: 'nobody' })).toEqual({ voices: [] })

  expect(await agent.read('choose_voice', { id: line, voiceId: 'v-birch' })).toMatchObject({ done: true, step: { summary: 'change the voice of Line' } })
  expect((await film.node(line)).voice).toEqual({ id: 'v-birch', name: 'Birch', type: 'preset' })
  expect(await agent.refused('choose_voice', { id: line, voiceId: 'made-up' })).toBe('This voice is not known. Choose one that Higgsfield lists.')
  // What was read before is there without a connection too.
  list = null
  expect(await agent.read('search_voices')).toEqual({ voices: [
    { id: 'v-birch', name: 'Birch', usedLast: true }, { id: 'v-alder', name: 'Alder' }, { id: 'v-anna', name: 'Anna, whispering', mine: true },
  ] })
  list = [ALDER, BIRCH, ANNA]
})

it('tells an Agent which Models speak with one of these voices, and which have a list of their own', async () => {
  const { film, agent } = await startIn(shared(), 'Models')
  const read = async (id: string) => {
    await film.add('audio', id, '', id)
    return agent.read<{ voice?: string; settings?: { name: string }[] }>('read_model', { id })
  }
  expect(await read('qwen_audio_tts')).toMatchObject({ voice: 'required' })
  expect(await read('seed_audio')).toMatchObject({ voice: 'possible' })
  const own = await read('inworld_text_to_speech')
  expect(own).not.toHaveProperty('voice')
  expect(own.settings).toContainEqual(expect.objectContaining({ name: 'voice', required: true }))
  expect(await read('sonilo_music')).not.toHaveProperty('voice')
})

it('gives a very long list of voices in parts', async () => {
  const { agent } = await startIn(shared(), 'Many')
  list = Array.from({ length: 900 }, (_, index) => voice(`v-${index}`, `${index} ${'ж🎬"'.repeat(40)}`))
  const ids: string[] = []
  for (let from: number | undefined = 0; from !== undefined;) {
    const { text } = await agent.textOf('search_voices', { from })
    expect(Buffer.byteLength(text)).toBeLessThan(MOST_BYTES)
    const { voices, more } = JSON.parse(text) as Found
    ids.push(...voices.map(({ id }) => id))
    from = more === undefined ? undefined : Number(/from (\d+)\.$/.exec(more)![1])
  }
  expect(ids).toEqual(list.map(({ id }) => id))
  list = [ALDER, BIRCH, ANNA]
})

it('tells an Agent which voice a Node speaks with, and that it is missing', async () => {
  const { core, film, agent } = await startIn(shared(), 'Missing')
  const line = await film.add('audio', 'Line', 'Hold the door!', 'qwen_audio_tts')
  await core.refreshVoices()
  const node = () => agent.read<{ voice?: object; problems?: string[] }>('read_node', { id: line })
  expect(await node()).toMatchObject({ problems: ['Set "voice" first.'] })
  expect(await node()).not.toHaveProperty('voice')
  await film.act('choose_voice', { id: line, voiceId: 'v-anna' })
  expect(await node()).toMatchObject({ voice: { id: 'v-anna', name: 'Anna, whispering' } })
  expect(await node()).not.toHaveProperty('problems')

  list = [ALDER]
  await core.refreshVoices()
  // The sentence with which Generate is refused.
  const { reason } = await core.run({ kind: 'user' }, 'generate', { id: line, credits: 100 }) as { reason: string }
  expect(reason).toContain('"Anna, whispering" is gone')
  expect(await node()).toMatchObject({ voice: { name: 'Anna, whispering' }, problems: [reason] })
})
