import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { CoreOptions, ListedVoice } from '../../src/core'
import { assetsOf } from '../../src/shared/board'
import { unsettled } from '../../src/shared/runs'
import { recordedModel } from '../standIn'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, openTestCore, refused, soundFile, testGenerator } from './helper'
import { redo, undo } from './undoing'
import { statesOf, usedIn } from './uploads'

/** How Audio Nodes generate speech, music and sounds, and what becomes of them. The rest is as for pictures. */

const ALDER: ListedVoice = { id: 'v-alder', name: 'Alder', type: 'preset', example: null }
const MP3 = 'ID3\x04\0\0a short line'

/** A Project whose Models are as Higgsfield described them. `web` is what is found at `https://example.com/<name>`. */
async function studio(web: Record<string, string | Response> = {}, options: CoreOptions = {}) {
  const fake = testGenerator()
  const folder = await newDataFolder()
  const open = ({ generator } = fake) => openTestCore(folder, {
    generator, voices: async () => [ALDER],
    models: { list: async () => [], get: async (id) => recordedModel(id) },
    fetch: async (address) => {
      const found = web[basename(address)]
      return typeof found === 'string' ? new Response(Buffer.from(found, 'latin1')) : found!.clone()
    },
    ...options,
  })
  const core = await open()
  await core.refreshVoices()
  const film = await newProject(core)
  /** Presses Generate on an Audio Node, and Higgsfield hands out this file. */
  const make = async (id: string, file: string) => {
    await film.generate(id)
    await fake.finishAt((await film.node(id)).name, `https://example.com/${file}`)
  }
  return { fake, core, film, make, open, files: join(folder, 'files', 'Film') }
}

it('speaks a linked text as it stands, in the value its Model wants it in, with a voice only for one that takes it', async () => {
  const { fake, core, film } = await studio()
  const scenario = await film.add('text', 'Scenario', '  “Hold the door!”\n\n@max — she *whispers*, 100 %.  ')
  const line = await film.add('audio', 'Line', '', 'text2speech_v2')
  await film.act('link', { from: scenario, to: line })
  expect(await refused(core, 'generate', { id: line, credits: ENOUGH })).toBe('Set "voice" and "variant" first.')
  await film.act('choose_voice', { id: line, voiceId: ALDER.id })
  await film.act('change_setting', { id: line, name: 'variant', value: 'elevenlabs' })
  const said = '“Hold the door!”\n\n@max — she *whispers*, 100 %.'
  const sentTo = async (modelId?: string, voice?: string) => {
    if (modelId) await film.act('choose_model', { id: line, modelId })
    if (modelId === 'sonilo_music') await film.act('change_setting', { id: line, name: 'duration', value: 12.5 })
    if (voice) await film.act('change_setting', { id: line, name: 'voice', value: voice })
    await film.generate(line)
    await fake.finish('Line', 'sound', 'audio/mpeg')
    await expect.poll(() => statesOf(core)).not.toContain('accepted')
    await expect.poll(async () => (await core.snapshot()).rows.runs.at(-1)!.state).toBe('done')
    return fake.sent.at(-1)!.settings
  }
  expect(await sentTo()).toEqual({ prompt: said, variant: 'elevenlabs', voice_id: 'v-alder', voice_type: 'preset' })
  expect(await sentTo('elevenlabs_v4')).toMatchObject({ dialogue: [{ text: said, voice_id: 'v-alder', voice_type: 'preset' }] })
  expect(await sentTo('inworld_text_to_speech', 'Hank (en)')).toEqual({ prompt: said, voice: 'Hank (en)' })
  // Neither the voice of the character nor one that another Model has of its own.
  expect(await sentTo('sonilo_music')).toEqual({ prompt: said, duration: 12.5 })
  expect(await sentTo('qwen_audio_tts')).toMatchObject({ prompt: said, voice_id: 'v-alder', voice_type: 'preset' })
  expect(fake.sent.at(-1)!.settings).not.toHaveProperty('voice')
})

it('sends no text that is too long, and never a part of it', async () => {
  const { fake, core, film } = await studio()
  const [first, second] = [await film.add('text', 'One', 'x'.repeat(4000)), await film.add('text', 'Two', 'y'.repeat(4000))]
  const line = await film.add('audio', 'Line', '', 'text2speech_v2')
  await film.act('choose_voice', { id: line, voiceId: ALDER.id })
  await film.act('change_setting', { id: line, name: 'variant', value: 'elevenlabs' })
  await film.act('link', { from: first, to: line })
  expect(await core.price(line)).toEqual({ credits: 2 })
  await film.act('link', { from: second, to: line })
  const tooLong = 'The full text is 3,002 characters too long: it has 8,002, and 5,000 is the most Text to Speech V2 takes. Shorten it or change "variant".'
  expect(await refused(core, 'generate', { id: line, credits: ENOUGH })).toBe(tooLong)
  expect(await core.price(line)).toEqual({ unknown: tooLong })
  expect(fake.sent).toEqual([])
  await film.act('change_setting', { id: line, name: 'variant', value: 'minimax' })
  await film.generate(line)
  await expect.poll(() => fake.sent).toHaveLength(1)
  expect(fake.sent[0]!.settings.prompt).toBe(`${'x'.repeat(4000)}\n\n${'y'.repeat(4000)}`)
})

const PCM = Buffer.from(Int16Array.from({ length: 4000 }, (_, at) => 9000 * Math.sin(at / 9)).buffer).toString('latin1')
const box = (brand: string) => `\0\0\0\x20ftyp${brand}\0\0\0\0a sound`
it.each<[string, string, string]>([
  ['an MP3', MP3, 'Line.mp3'],
  ['an MP3 without a list of what is in it', '\xff\xfb\x90\x64 and so on', 'Line.mp3'],
  ['a WAV', 'RIFF\x24\0\0\0WAVEfmt ', 'Line.wav'],
  ['Opus', `OggS${'\0'.repeat(24)}OpusHead`, 'Line.ogg'],
  ['AAC', box('M4A '), 'Line.m4a'],
  // Only sounds are asked for, whatever else such a file could hold.
  ['AAC packed as a video is', box('isom'), 'Line.m4a'],
  // A Model offers samples without anything that says what they are. Nobody can play them, but they are paid for.
  ['bare samples', PCM, 'Line.bin'],
])('keeps %s as it came, with the ending that fits it', async (_what, content, file) => {
  const { core, film, make, files } = await studio({ line: content })
  const line = await film.add('audio', 'Line', 'Quiet rain', 'seed_audio')
  await make(line, 'line')
  await expect.poll(() => film.results()).toEqual(['Line: new'])
  expect((await film.board()).results[0]).toMatchObject({ file, kind: 'audio', practice: false, prompt: 'Quiet rain', modelName: 'Seed Audio 1.0' })
  expect(await readFile(join(files, file), 'latin1')).toBe(content)
  expect(await usedIn(core)).toBe(2)
})

it.each<[string, string | Response, string]>([
  ['a page that says no', '<!doctype html><p>Sign in, bitte schön</p>', 'What Higgsfield handed out is no sound this app can open.'],
  ['a picture', '\x89PNG\r\n\x1a\n\0\0\0', 'What Higgsfield handed out is no sound this app can open.'],
  ['a sound whose end is missing', new Response(MP3, { headers: { 'content-length': '9000' } }), 'The file could not be fetched from Higgsfield.'],
])('makes no Result of %s, and goes on asking', async (_what, content, says) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const web = { line: content }
  const { fake, core, film, make, files } = await studio(web)
  const line = await film.add('audio', 'Line', 'Quiet rain', 'seed_audio')
  await make(line, 'line')
  await expect.poll(async () => (await core.snapshot()).rows.jobs[0]).toMatchObject({ state: 'accepted', reason: says })
  expect(await film.results()).toEqual([])
  expect(await readdir(files).catch(() => [])).toEqual([])
  web.line = MP3
  await fake.finishAt('Line', 'https://example.com/line')
  await expect.poll(() => film.results()).toEqual(['Line: new'])
  expect(fake.sent).toHaveLength(1)
})

it('brings a sound that Higgsfield was still making when the app was closed, and says so of one that was not sent', async () => {
  const { fake, core, film, open } = await studio({ line: MP3 })
  const line = await film.add('audio', 'Line', 'Quiet rain', 'seed_audio')
  await film.act('change_variants', { id: line, variants: 2 })
  fake.answers.send = async () => (fake.sent.length === 1 ? 'job-1' : new Promise<string>(() => {}))
  await film.generate(line)
  await expect.poll(() => statesOf(core)).toEqual(expect.arrayContaining(['accepted', 'sending']))
  await core.close()
  const next = testGenerator()
  const again = await open(next)
  await next.finishAt('Line', 'https://example.com/line')
  await expect.poll(() => film.results(again)).toEqual(['Line: new'])
  expect(next.followed).toEqual([{ job: 'job-1', name: 'Line' }])
  expect([...fake.sent, ...next.sent]).toHaveLength(2)
  const { rows } = await again.snapshot()
  expect(unsettled(rows.runs, rows.jobs, line)).toMatchObject([{ says: expect.stringMatching(/^It is not known whether Higgsfield made 1 of 2 results/) }])
}, 90_000)

it('keeps, undoes and moves a sound to another Mac as it does a picture', async () => {
  const { film, make, core } = await studio({ line: MP3, bare: PCM })
  const line = await film.add('audio', 'Line', 'Quiet rain', 'seed_audio')
  for (const [file, count] of [['line', 1], ['bare', 2]] as const) {
    await make(line, file)
    await expect.poll(() => film.results()).toHaveLength(count)
  }
  const [first, second] = (await film.board()).results
  await film.act('keep_result', { id: first!.id })
  await film.act('trash_result', { id: second!.id })
  await undo(core, film.id)
  await undo(core, film.id)
  expect(await film.results()).toEqual(['Line: new', 'Line: new'])
  await redo(core, film.id)
  expect(await film.results()).toEqual(['Line: kept', 'Line: new'])

  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const other = await studio()
  const { id } = await accepted<{ id: string }>(other.core, 'import_project', { path })
  const { rows } = await other.core.snapshot()
  const moved = rows.results.filter(({ projectId }) => projectId === id)
  expect(moved.map(({ name, status, file, credits }) => [name, status, file, credits])).toEqual([['Line', 'kept', 'Line.mp3', 2], ['Line', 'new', 'Line.bin', 2]])
  expect(await Promise.all(moved.map(async (each) => readFile((await other.core.fileOf(each.id))!, 'latin1')))).toEqual([MP3, PCM])
  expect(await usedIn(other.core)).toBe(await usedIn(core))
})

it('gives a kept sound to a video: one that Higgsfield made by its Job, one of the user after uploading it', async () => {
  const { fake, core, film, make } = await studio({ line: MP3 })
  const line = await film.add('audio', 'Line', 'Hold the door!', 'seed_audio')
  const clip = await film.add('video', 'Clip', 'She turns around', 'seedance_2_0')
  await film.act('link', { from: line, to: clip })
  await film.picture(clip, 'anna.png', 'image_references')
  await make(line, 'line')
  await expect.poll(() => film.results()).toContain('Line: new')
  // It is not one of the Assets yet.
  expect(await refused(core, 'generate', { id: clip, credits: ENOUGH })).toBe('Keep a result in "Line" first.')
  const [made] = (await film.board()).results.filter(({ nodeId }) => nodeId === line)
  await film.act('keep_result', { id: made!.id })
  const { id: own } = await film.act('add_file', { nodeId: clip, path: await soundFile('door.m4a'), port: 'audio_references' })
  const board = await film.board()
  expect(assetsOf(board, line).map(({ id }) => id)).toEqual([made!.id])

  expect(await core.price(clip)).toEqual({ credits: 2 })
  expect(fake.asked.at(-1)!.settings).toMatchObject({ audio_references: [made!.id, own] })
  expect(fake.uploaded).toEqual([])
  await film.generate(clip)
  await expect.poll(() => fake.sent).toHaveLength(2)
  expect(fake.uploaded.map((path) => basename(path)).toSorted()).toEqual(['anna.png', 'door.m4a'])
  expect(fake.sentFiles[1]).toMatchObject({ [made!.id]: 'job-1', [own]: expect.stringMatching(/^upload-/) })
})
