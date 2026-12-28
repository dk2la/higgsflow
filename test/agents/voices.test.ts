import { expect, it } from 'vitest'
import { recordedModel } from '../standIn'
import { sharedCore, startIn } from './helper'

const voice = (id: string, name: string, type: string) => ({ id, name, type, example: null })
let list = [voice('v-alder', 'Alder', 'preset'), voice('v-anna', 'Anna, whispering', 'element')]
const shared = sharedCore({ models: { list: async () => [], get: async (id) => recordedModel(id) }, voices: async () => list })

it('tells an Agent which voice a Node speaks with, and that it is missing', async () => {
  const { core, film, agent } = await startIn(shared(), 'Film')
  const line = await film.add('audio', 'Line', 'Hold the door!', 'qwen_audio_tts')
  await core.refreshVoices()
  const node = () => agent.read<{ voice?: object; problems?: string[] }>('read_node', { id: line })
  expect(await node()).toMatchObject({ problems: ['Set "voice" first.'] })
  expect(await node()).not.toHaveProperty('voice')
  await film.act('choose_voice', { id: line, voiceId: 'v-anna' })
  expect(await node()).toMatchObject({ voice: { id: 'v-anna', name: 'Anna, whispering' } })
  expect(await node()).not.toHaveProperty('problems')

  list = list.slice(0, 1)
  await core.refreshVoices()
  // The sentence with which Generate is refused.
  const { reason } = await core.run({ kind: 'user' }, 'generate', { id: line, credits: 100 }) as { reason: string }
  expect(reason).toContain('"Anna, whispering" is gone')
  expect(await node()).toMatchObject({ voice: { name: 'Anna, whispering' }, problems: [reason] })
})
