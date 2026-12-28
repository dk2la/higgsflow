import { join } from 'node:path'
import { expect, it } from 'vitest'
import { CliFailure, higgsfieldCli } from '../../src/main/higgsfield'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import { noNetwork, noWorkspace, signedOut, unknownModel } from '../standIn/failures'

/** The part of the app that talks to Higgsfield, on a stand-in for the CLI. */
async function connected(limit?: number) {
  const cli = await standIn(await emptyFolder())
  return { cli, higgsfield: higgsfieldCli(cli, limit) }
}

it('lists the Models a Node can use, and describes one', async () => {
  const { cli, higgsfield } = await connected()
  const models = await higgsfield.listModels()
  expect(models).toContainEqual({ id: 'kling3_0', name: 'Kling v3.0', kind: 'video' })
  expect(new Set(models.map((model) => model.kind))).toEqual(new Set(['image', 'video', 'audio', '3d']))

  const kling = await higgsfield.getModel('kling3_0')
  expect(kling).toMatchObject({ id: 'kling3_0', name: 'Kling v3.0', kind: 'video' })
  expect(kling.params).toContainEqual({ name: 'mode', type: 'string', default: 'std', required: false, enum: ['std', 'pro', '4k'] })
  expect(kling.params).toContainEqual({ name: 'start_image', type: 'object|null', default: null, required: false })
  expect(await cli.calls()).toEqual([['model', 'list', '--json'], ['model', 'get', 'kling3_0', '--json']])
})

it('lists all voices, page by page, with those the user cloned and without those that are not ready', async () => {
  const { cli, higgsfield } = await connected()
  const voices = await higgsfield.listVoices()
  expect(voices.map(({ name }) => name)).toEqual(['Alder', 'Birch', 'Clover', 'Dahlia', 'Elm', 'Fern', 'Grandma', 'Anna, whispering'])
  expect(voices[0]).toEqual({ id: '00000000-0000-4000-8000-000000000101', name: 'Alder', type: 'preset', example: null })
  expect(voices[2]).toMatchObject({ name: 'Clover', example: 'https://example.com/clover.mp3' })
  expect(voices[6]).toMatchObject({ name: 'Grandma', type: 'element' })
  expect(await cli.calls()).toEqual([
    ['voices', 'list', '--size', '100', '--json'], ['voices', 'list', '--size', '100', '--cursor', 'page-2', '--json'],
  ])
})

it('takes a list of voices only as a whole, and does not go round in circles', async () => {
  const { cli, higgsfield } = await connected()
  const page = (cursor: string | null) => ({ json: { cursor, items: [{ id: 'a', name: 'Alder', voice_type: 'preset', status: 'completed' }] } })
  await cli.answer('voices list', { pages: { '': page('next'), next: noNetwork } })
  await expect(higgsfield.listVoices()).rejects.toMatchObject({ exit: 3 })
  await cli.answer('voices list', { pages: { '': page('next'), next: page('next') } })
  await expect(higgsfield.listVoices()).rejects.toMatchObject({ exit: 0, message: "Higgsfield’s CLI gave an answer that HiggsFlow does not understand." })
  // Only an address on the web is one to listen to.
  await cli.answer('voices list', { json: { cursor: null, items: [{ id: 'a', name: 'Alder', voice_type: 'preset', status: 'completed', preview_url: 'file:///etc/hosts' }] } })
  expect(await higgsfield.listVoices()).toEqual([{ id: 'a', name: 'Alder', type: 'preset', example: null }])
})

it('starts it without a shell, and only with an id that cannot be taken for something else', async () => {
  const cli = await standIn(join(await emptyFolder(), 'My programs; $HOME'))
  const higgsfield = higgsfieldCli(cli)
  expect(await higgsfield.getModel('z_image')).toMatchObject({ name: 'Z Image' })
  for (const id of ['--help', '@/etc/hosts', 'z_image; ls', '$HOME', '', undefined]) {
    await expect(higgsfield.getModel(id)).rejects.toThrow('Not a model id')
  }
  expect(await cli.calls()).toEqual([['model', 'get', 'z_image', '--json']])
})

it('gives up when the CLI does not answer in time, and ends it', async () => {
  const { cli, higgsfield } = await connected(1000)
  await cli.answer('model get', { hangs: true })
  await expect(higgsfield.getModel('kling3_0')).rejects.toThrow("Higgsfield’s CLI did not answer in time.")
})

it("fails with Higgsfield's own words and exit code, without its hints for a terminal", async () => {
  const { cli, higgsfield } = await connected()
  const failure = async (answer: Answer) => {
    await cli.answer('model get', answer)
    return higgsfield.getModel('kling3_0').catch((error: unknown) => error)
  }
  for (const [answer, exit, message] of [
    [signedOut, 2, 'Not authenticated.'],
    [noNetwork, 3, 'Higgsfield API request failed.'],
    [noWorkspace, 4, 'No workspace selected.'],
    [unknownModel, 4, 'No model with job_type "no_such_model".'],
  ] as const) {
    const error = await failure(answer)
    expect(error).toBeInstanceOf(CliFailure)
    expect(error).toMatchObject({ exit, message })
  }
})

it('does not take half an answer for a whole one', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('model get', { json: { job_type: 'kling3_0', display_name: 'Kling v3.0', type: 'video', params: [] }, cutOff: true })
  await expect(higgsfield.getModel('kling3_0')).rejects.toMatchObject({ exit: null, message: "Higgsfield’s CLI stopped before it had answered." })
  // Or it ends as if all was well.
  await cli.answer('model list', { stdout: '[\n  {\n    "display_name": "Kling v3.0",\n    "job_ty' })
  await expect(higgsfield.listModels()).rejects.toMatchObject({ exit: 0, message: "Higgsfield’s CLI gave an answer that HiggsFlow does not understand." })
})

it('refuses what an unknown version answers in another form', async () => {
  const { cli, higgsfield } = await connected()
  const NOT_UNDERSTOOD = { exit: 0, message: "Higgsfield’s CLI gave an answer that HiggsFlow does not understand." }
  await cli.answer('model list', { json: { items: [{ id: 'kling3_0', name: 'Kling v3.0', type: 'video' }] } })
  await expect(higgsfield.listModels()).rejects.toMatchObject(NOT_UNDERSTOOD)
  // Without a word about its settings, the Model would seem to have none.
  await cli.answer('model get', { json: { job_type: 'kling3_0', display_name: 'Kling v3.0', type: 'video', settings: [] } })
  await expect(higgsfield.getModel('kling3_0')).rejects.toMatchObject(NOT_UNDERSTOOD)
  // Something new beside the known is no reason to refuse.
  await cli.answer('model get', { json: { job_type: 'kling3_0', display_name: 'Kling v3.0', type: 'video', params: [], tags: ['new'] } })
  expect(await higgsfield.getModel('kling3_0')).toEqual({ id: 'kling3_0', name: 'Kling v3.0', kind: 'video', params: [], rules: [] })
})

it('says when the CLI cannot be started', async () => {
  // A folder is no program, and one that was there a moment ago may be gone.
  for (const file of [await emptyFolder(), '/nowhere/higgsfield']) {
    const higgsfield = higgsfieldCli({ toStart: async () => ({ file, env: {} }) })
    await expect(higgsfield.listModels()).rejects.toMatchObject({ exit: null, message: 'Higgsfield’s CLI could not be started.' })
  }
})
