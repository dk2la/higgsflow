import { join } from 'node:path'
import { expect, it } from 'vitest'
import { CliFailure, higgsfieldCli } from '../../src/main/higgsfield'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import { noNetwork, noWorkspace, signedOut, unknownModel } from '../standIn/failures'

/** The part of the app that talks to Higgsfield, on a stand-in for the CLI. */
async function connected(limit?: number) {
  const cli = await standIn(await emptyFolder())
  return { cli, higgsfield: higgsfieldCli(cli.toStart, limit) }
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

it('starts it without a shell, and only with an id that cannot be taken for something else', async () => {
  const cli = await standIn(join(await emptyFolder(), 'My programs; $HOME'))
  const higgsfield = higgsfieldCli(cli.toStart)
  expect(await higgsfield.getModel('z_image')).toMatchObject({ name: 'Z Image' })
  for (const id of ['--help', '@/etc/hosts', 'z_image; ls', '$HOME', '', undefined]) {
    await expect(higgsfield.getModel(id)).rejects.toThrow('Not a model id')
  }
  expect(await cli.calls()).toEqual([['model', 'get', 'z_image', '--json']])
})

it('gives up when the CLI does not answer in time, and ends it', async () => {
  const { cli, higgsfield } = await connected(1000)
  await cli.answer('model get', { hangs: true })
  await expect(higgsfield.getModel('kling3_0')).rejects.toThrow("Higgsfield's CLI did not answer in time.")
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
  await expect(higgsfield.getModel('kling3_0')).rejects.toMatchObject({ exit: null, message: "Higgsfield's CLI stopped before it had answered." })
  // Or it ends as if all was well.
  await cli.answer('model list', { stdout: '[\n  {\n    "display_name": "Kling v3.0",\n    "job_ty' })
  await expect(higgsfield.listModels()).rejects.toMatchObject({ exit: 0, message: "Higgsfield's CLI gave an answer that HiggsFlow does not understand." })
})

it('refuses what an unknown version answers in another form', async () => {
  const { cli, higgsfield } = await connected()
  const NOT_UNDERSTOOD = { exit: 0, message: "Higgsfield's CLI gave an answer that HiggsFlow does not understand." }
  await cli.answer('model list', { json: { items: [{ id: 'kling3_0', name: 'Kling v3.0', type: 'video' }] } })
  await expect(higgsfield.listModels()).rejects.toMatchObject(NOT_UNDERSTOOD)
  // Without a word about its settings, the Model would seem to have none.
  await cli.answer('model get', { json: { job_type: 'kling3_0', display_name: 'Kling v3.0', type: 'video', settings: [] } })
  await expect(higgsfield.getModel('kling3_0')).rejects.toMatchObject(NOT_UNDERSTOOD)
  // Something new beside the known is no reason to refuse.
  await cli.answer('model get', { json: { job_type: 'kling3_0', display_name: 'Kling v3.0', type: 'video', params: [], tags: ['new'] } })
  expect(await higgsfield.getModel('kling3_0')).toEqual({ id: 'kling3_0', name: 'Kling v3.0', kind: 'video', params: [], rules: [] })
})

it('says when the CLI is not there, or cannot be started', async () => {
  const at = (file: string) => higgsfieldCli(() => ({ file, env: {} })).listModels()
  await expect(at('/nowhere/higgsfield')).rejects.toMatchObject({ exit: null, message: "Higgsfield's CLI was not found." })
  // A folder is no program.
  await expect(at(await emptyFolder())).rejects.toMatchObject({ exit: null, message: "Higgsfield's CLI could not be started." })
})
