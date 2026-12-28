import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Refusal, UnknownFile, type FilesOfOrder, type Order } from '../../src/core'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import { noNetwork, noNetworkElsewhere, noWorkspace, refusedWith, serverBroken, signedOut, signedOutElsewhere, unknownFile } from '../standIn/failures'

/** How the app gives Higgsfield the files that a Job needs, on a stand-in for the CLI. */
async function connected(times: { timeToUpload?: number } = {}) {
  const folder = await emptyFolder()
  const cli = await standIn(join(folder, 'programs'))
  const path = join(folder, 'Anna "1" --json.png')
  await writeFile(path, 'a picture')
  return { cli, higgsfield: higgsfieldCli(cli, 2000, undefined, times), path }
}

const [UPLOAD, JOB, TAKEN] = ['b1', 'b2', 'b3'].map((end) => `00000000-0000-4000-8000-0000000000${end}`) as [string, string, string]
const NO_FILE = '00000000-0000-4000-8000-000000000000'
/** The ids of Results in the app, and under which ones Higgsfield has their files. */
const FILES: FilesOfOrder = new Map([['own', { id: UPLOAD, uploaded: true }], ['made', { id: JOB, uploaded: false }]])
const NONE: FilesOfOrder = new Map()
const order = (settings: Record<string, unknown>, id = 'gpt_image_2_5'): Order =>
  ({ model: { id, name: 'Any', kind: 'image' }, settings, name: 'Anna' })
const going = () => new AbortController().signal

it('uploads a file by its path and gives the id Higgsfield has for it', async () => {
  const { cli, higgsfield, path } = await connected()
  for (const json of [{ id: UPLOAD, type: 'media_input', url: 'https://example.com/a.png' }, [UPLOAD], { media: { id: UPLOAD } }, { upload_id: UPLOAD, workspace_id: JOB }]) {
    await cli.answer('upload create', { json })
    expect(await higgsfield.upload(path, going())).toEqual({ id: UPLOAD })
  }
  expect(new Set((await cli.calls()).map((args) => args.join('|')))).toEqual(new Set([`upload|create|${path}|--json`]))
})

it.each<[string, Answer, string]>([
  ['no connection', noNetwork, 'No connection to Higgsfield.'],
  ['no connection in other words', noNetworkElsewhere, 'No connection to Higgsfield.'],
  ['being signed out', signedOutElsewhere, 'Signed out of Higgsfield.'],
  ['no answer in time', { hangs: true }, 'Higgsfield’s CLI did not answer in time.'],
  ['half an answer', { json: { id: UPLOAD }, cutOff: true }, 'Higgsfield’s CLI stopped before it had answered.'],
  ['an answer without an id', { json: { ok: true, url: 'https://example.com/a.png' } }, 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.'],
  ['words nobody knows', { exit: 3, stderr: 'Error: This type of file is not supported.\n' }, 'This type of file is not supported.'],
])('knows that a file is not there after %s, and does not try by itself', async (_what, answer, says) => {
  const { cli, higgsfield, path } = await connected({ timeToUpload: 1000 })
  await cli.answer('upload create', answer)
  await expect(higgsfield.upload(path, going())).rejects.toEqual(new Refusal(says))
  expect(await cli.calls()).toHaveLength(1)
})

it('ends an upload when the app quits', async () => {
  const { cli, higgsfield, path } = await connected()
  await cli.answer('upload create', { hangs: true })
  const quit = new AbortController()
  const uploaded = higgsfield.upload(path, quit.signal)
  uploaded.catch(() => {})
  await expect.poll(() => cli.running('upload create')).toBeGreaterThan(0)
  quit.abort()
  await expect(uploaded).rejects.toThrow()
  await expect.poll(() => cli.running('upload create')).toBe(0)
})

it('sends a Job with the ids of its files, never with their paths', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate create', { json: [TAKEN] })
  expect(await higgsfield.send(order({ prompt: 'fox', image_references: ['own', 'made', 'own'], start_image: 'made', end_image: null }), FILES)).toEqual({ id: TAKEN })
  await higgsfield.send(order({ input_video: 'own', location_image: 'made', character_images: ['own', 'made'], audio_references: ['own'] }), FILES)
  expect((await cli.calls()).map((args) => args.slice(3, -1))).toEqual([
    ['--prompt', 'fox', '--image_references', UPLOAD, '--image_references', JOB, '--image_references', UPLOAD, '--start_image', JOB],
    ['--input_video', JSON.stringify({ id: UPLOAD }), '--location_image', JSON.stringify({ id: JOB }), '--character_images', JSON.stringify([{ id: UPLOAD }, { id: JOB }]), '--audio_references', UPLOAD],
  ])
  // By oversight. Nothing is sent without a file that was meant to be in it.
  await expect(higgsfield.send(order({ prompt: 'fox', image_references: ['own', 'other'] }), FILES)).rejects.toThrow(Refusal)
  expect(await cli.calls()).toHaveLength(2)
})

it.each<[string, Answer]>([
  ['a picture', unknownFile('Image input')], ['a video', unknownFile('Video input')], ['a sound', unknownFile('Audio input')],
  ['any file', unknownFile('Asset')], ['something it does not name', refusedWith(404, 'Not Found')],
])('says that Higgsfield no longer knows %s, which certainly made nothing', async (_what, answer) => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate create', answer)
  await expect(higgsfield.send(order({ prompt: 'fox', image_references: ['own'] }), FILES)).rejects.toBeInstanceOf(UnknownFile)
  // Without files, that is no reason to send it again.
  const refused: unknown = await higgsfield.send(order({ prompt: 'fox' }), NONE).catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(Refusal)
  expect(refused).not.toBeInstanceOf(UnknownFile)
  expect(await cli.calls('generate create')).toHaveLength(2)
})

it('does not take a Job that is not found for a file that is not: it may have been made', async () => {
  const { cli, higgsfield } = await connected()
  for (const answer of [{ exit: 3, stderr: 'Error: Job not found\n' }, { exit: 3, stderr: 'Error: The result was not found\n' }, refusedWith(404, 'Job not found')]) {
    await cli.answer('generate create', answer)
    await expect(higgsfield.send(order({ prompt: 'fox', image_references: ['own'] }), FILES)).rejects.not.toBeInstanceOf(Refusal)
  }
})

it('says which workspace pays, or why that is not known', async () => {
  const { cli, higgsfield } = await connected()
  expect(await higgsfield.workspace()).toBe('00000000-0000-4000-8000-0000000000a1')
  for (const [answer, says] of [[signedOut, 'Signed out of Higgsfield.'], [noWorkspace, 'No workspace chosen.'], [{ json: [] }, 'No workspace chosen.'], [noNetworkElsewhere, 'No connection to Higgsfield.']] as const) {
    await cli.answer('workspace list', answer as Answer)
    await expect(higgsfield.workspace()).rejects.toEqual(new Refusal(says))
  }
})

it('asks for a price with the files Higgsfield has only if the Model looks into them, and never uploads one', async () => {
  const { cli, higgsfield } = await connected()
  const references = { prompt: 'fox', video_references: ['made'] }
  let looked = 0
  const known = (files: FilesOfOrder | null) => async () => { looked++; return files }
  expect(await higgsfield.price(order(references), known(FILES))).toEqual({ credits: expect.any(Number) })
  expect(looked).toBe(0)
  for (const answer of [unknownFile('Video input'), unknownFile('Asset'), serverBroken]) {
    await cli.answer('generate cost', answer)
    await cli.answer('generate cost gpt_image_2_5', answer)
    expect(await higgsfield.price(order(references), known(null))).toEqual({ unknown: expect.stringMatching(/HiggsFlow does not send (yours )?only to ask\./) })
    // It has them, so that is not the reason.
    expect(await higgsfield.price(order(references), known(FILES))).toEqual({ unknown: expect.not.stringContaining('HiggsFlow') })
  }
  await cli.answer('generate cost gpt_image_2_5', { ...unknownFile('Video input'), afterwards: { 'generate cost gpt_image_2_5': { json: { credits: 4 } } } })
  const before = (await cli.calls()).length
  expect(await higgsfield.price(order(references), known(FILES))).toEqual({ credits: 4 })
  expect((await cli.calls()).slice(before).map((args) => args.at(-2))).toEqual([NO_FILE, JOB])
  expect(await cli.calls('upload')).toEqual([])
})
