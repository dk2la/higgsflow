import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { CoreOptions, ListedVoice } from '../../src/core'
import { isMissing, voicesToChoose } from '../../src/shared/voices'
import { recordedModel } from '../standIn'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, NOON, openTestCore, refused, testGenerator } from './helper'
import { next, redo, rowsOf, undo } from './undoing'

const ALDER: ListedVoice = { id: 'v-alder', name: 'Alder', type: 'preset', example: null }
const BIRCH: ListedVoice = { id: 'v-birch', name: 'Birch', type: 'preset', example: 'https://example.com/birch.mp3' }
const GRANDMA: ListedVoice = { id: 'v-grandma', name: 'Grandma', type: 'element', example: null }

/** A core with the Models as Higgsfield described them, and voices that may be out of reach. The clock goes on with every look at it. */
async function speaking(folder?: string, options: CoreOptions = {}) {
  const higgsfield = { online: true, voices: [ALDER, BIRCH, GRANDMA] }
  const fake = testGenerator()
  let time = NOON
  const core = await openTestCore(folder, {
    now: () => ++time, generator: fake.generator,
    models: { list: async () => [], get: async (id) => recordedModel(id) },
    voices: async () => {
      if (!higgsfield.online) throw new Error('offline')
      return higgsfield.voices
    },
    ...options,
  })
  /** What the user sees in the list: those used last, then the others. */
  const shown = async () => {
    const { usedLast, others } = voicesToChoose((await rowsOf(core)).voices)
    return [usedLast.map(({ name }) => name), others.map(({ name }) => name)]
  }
  return { core, higgsfield, fake, shown }
}

it('remembers the voices, so that they can be chosen without a connection, those used last first', async () => {
  const folder = await newDataFolder()
  const { core, shown } = await speaking(folder)
  expect(await shown()).toEqual([[], []])
  expect(await core.refreshVoices()).toBe(true)
  expect(await shown()).toEqual([[], ['Alder', 'Birch', 'Grandma']])
  const film = await newProject(core)
  const [anna, max] = [await film.add('audio', 'Anna', 'Hello', 'qwen_audio_tts'), await film.add('audio', 'Max', 'Hi', 'qwen_audio_tts')]
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  await film.act('choose_voice', { id: max, voiceId: BIRCH.id })
  expect(await shown()).toEqual([['Birch', 'Grandma'], ['Alder']])
  await core.close()

  const again = await speaking(folder)
  again.higgsfield.online = false
  expect(await again.core.refreshVoices()).toBe(false)
  expect(await again.shown()).toEqual([['Birch', 'Grandma'], ['Alder']])
  await accepted(again.core, 'choose_voice', { id: anna, voiceId: ALDER.id })
  expect((await rowsOf(again.core)).nodes.find(({ id }) => id === anna)!.voice).toEqual({ id: 'v-alder', name: 'Alder', type: 'preset' })
})

it.each(['qwen_audio_tts', 'elevenlabs_v4'])('asks for the price with the chosen voice, exactly as it is sent then: %s', async (modelId) => {
  const { core, fake } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const anna = await film.add('audio', 'Anna', 'Hello', modelId)
  fake.answers.price = async ({ settings }) => ({ credits: JSON.stringify(settings).includes(GRANDMA.id) ? 3 : 2 })
  await film.act('choose_voice', { id: anna, voiceId: ALDER.id })
  expect(await core.price(anna)).toEqual({ credits: 2 })
  // Another voice is another price, not the one that is remembered.
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  expect(await core.price(anna)).toEqual({ credits: 3 })
  await film.act('generate', { id: anna, credits: 3 })
  await expect.poll(() => fake.sent.length).toBe(1)
  expect(fake.asked).toHaveLength(3)
  expect(fake.asked[1]!.settings).toEqual(fake.sent[0]!.settings)
  expect(JSON.stringify(fake.sent[0]!.settings)).toContain('"voice_id":"v-grandma","voice_type":"element"')
})

it('sets both values with one Action and one undo, which leaves alone what was used last', async () => {
  const { core, shown, fake } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const anna = await film.add('audio', 'Anna', 'Hello', 'qwen_audio_tts')
  expect(await refused(core, 'generate', { id: anna, credits: ENOUGH })).toBe('Set "voice" first.')
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  expect((await core.activity(1))[0]).toMatchObject({ actions: ['choose_voice'], summary: 'change the voice of Anna', changes: [{ table: 'nodes', id: anna }] })
  const voice = async () => (await film.node(anna)).voice
  expect(await voice()).toEqual({ id: 'v-grandma', name: 'Grandma', type: 'element' })
  // What is so already leaves no entry.
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  await undo(core, film.id)
  expect(await voice()).toBeNull()
  expect(await next(core, film.id)).toEqual(['change the Model of Anna', 'change the voice of Anna'])
  expect(await shown()).toEqual([['Grandma'], ['Alder', 'Birch']])
  await redo(core, film.id)
  await film.generate(anna)
  expect(fake.asked[0]!.settings).toMatchObject({ prompt: 'Hello', voice_id: 'v-grandma', voice_type: 'element' })
  fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await film.act('choose_voice', { id: anna, voiceId: null })
  expect(await voice()).toBeNull()
  expect((await core.activity(1))[0]!.summary).toBe('take the voice away from Anna')
})

it('keeps the voice of a character when its Model changes or its Node is copied, and counts generating as using it', async () => {
  const { core, shown, fake } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const [anna, max] = [await film.add('audio', 'Anna', 'Hello', 'qwen_audio_tts'), await film.add('audio', 'Max', 'Hi', 'qwen_audio_tts')]
  await film.act('choose_voice', { id: anna, voiceId: ALDER.id })
  await film.act('choose_voice', { id: max, voiceId: BIRCH.id })
  await film.act('choose_model', { id: anna, modelId: 'elevenlabs_v4' })
  await film.generate(anna)
  expect(fake.asked[0]!.settings).toMatchObject({ dialogue: [{ text: 'Hello', voice_id: 'v-alder', voice_type: 'preset' }] })
  expect(await shown()).toEqual([['Alder', 'Birch'], ['Grandma']])
  const { id: copy } = await film.act('duplicate_node', { id: anna })
  expect((await film.node(copy)).voice).toMatchObject({ name: 'Alder' })
})

it('refuses a voice where none can be chosen, and one that nobody knows', async () => {
  const { core } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const [music, line, text] = [await film.add('audio', 'Music', '', 'sonilo_music'), await film.add('audio', 'Line', '', 'inworld_text_to_speech'), await film.add('text', 'Style')]
  const choose = (id: string, voiceId = ALDER.id) => refused(core, 'choose_voice', { id, voiceId })
  expect(await choose(music)).toBe('Sonilo Music has no voice to choose.')
  expect(await choose(line)).toBe('Inworld Text to Speech has voices of its own. Choose one in its setting "voice".')
  expect(await choose(text)).toBe('A Text Node has no Model and no settings.')
  await film.act('choose_model', { id: line, modelId: 'qwen_audio_tts' })
  expect(await choose(line, 'nobody')).toBe('This voice is not known. Choose one that Higgsfield lists.')
  expect(await refused(core, 'change_setting', { id: line, name: 'voice_id', value: 'nobody' })).toBe('Qwen Audio 3.0 TTS Flash has no setting called "voice id".')
})

it('says so when a voice is gone, with its last name, until it is back', async () => {
  const { core, higgsfield, shown } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const anna = await film.add('audio', 'Anna', 'Hello', 'qwen_audio_tts')
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  higgsfield.voices = [ALDER, { ...GRANDMA, name: 'Grandma, older' }]
  await core.refreshVoices()
  higgsfield.voices = [ALDER]
  await core.refreshVoices()
  expect(await shown()).toEqual([[], ['Alder']])
  const GONE = 'The voice "Grandma, older" is gone or belongs to another account. Choose another one.'
  expect(await refused(core, 'generate', { id: anna, credits: ENOUGH })).toBe(GONE)
  expect(await refused(core, 'choose_voice', { id: anna, voiceId: GRANDMA.id })).toBe(GONE)
  // Nobody did that.
  expect((await core.activity(1))[0]!.actions).toEqual(['choose_voice'])
  higgsfield.voices = [GRANDMA]
  await core.refreshVoices()
  await film.generate(anna)
})

it('takes the name of a voice along in a Project file, and shows it as missing on another account', async () => {
  const { core } = await speaking()
  await core.refreshVoices()
  const film = await newProject(core)
  const anna = await film.add('audio', 'Anna', 'Hello', 'qwen_audio_tts')
  await film.act('choose_voice', { id: anna, voiceId: GRANDMA.id })
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })

  const other = await speaking()
  other.higgsfield.voices = [ALDER, BIRCH]
  await accepted(other.core, 'import_project', { path })
  const imported = async () => (await rowsOf(other.core)).nodes.find(({ kind }) => kind === 'audio')!
  const { voice, id } = await imported()
  expect(voice).toEqual({ id: 'v-grandma', name: 'Grandma', type: 'element' })
  // While nobody knows the voices there, nothing is said against it.
  expect(isMissing(voice!, (await rowsOf(other.core)).voices)).toBe(false)
  await other.core.refreshVoices()
  expect(await refused(other.core, 'generate', { id, credits: ENOUGH })).toBe('The voice "Grandma" is gone or belongs to another account. Choose another one.')
})
