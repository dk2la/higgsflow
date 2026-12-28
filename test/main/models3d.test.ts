import { expect, it } from 'vitest'
import { Refusal, type FilesOfOrder, type Order } from '../../src/core'
import { higgsfieldCli } from '../../src/main/higgsfield'
import type { MediaKind } from '../../src/shared/types'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import { noNetwork, signedOut } from '../standIn/failures'

/** Which files Higgsfield says a 3D model has, and how a Model gets one, on a stand-in for the CLI. */
const JOB = '00000000-0000-4000-8000-00000000000a'
const at = (path: string) => `https://example.com/${path}`

async function connected(answer: Answer) {
  const cli = await standIn(await emptyFolder())
  await cli.answer('generate get', answer)
  return { cli, higgsfield: higgsfieldCli(cli, 5000, undefined, { firstPause: 10, longestPause: 50 }) }
}
const order = (settings: Record<string, unknown> = {}, id = '3d_rigging', kind: MediaKind = '3d'): Order => ({ model: { id, name: 'Any', kind }, settings, name: 'Robot' })
const job = (more: object): Answer => ({ json: { id: '<id>', job_type: 'tripo_3d', status: 'completed', params: {}, result_url: null, min_result_url: null, ...more } })

/** Nobody has seen the answer for a 3D model with several files yet, so this is every form that is likely. */
const SEVERAL = job({
  display_name: 'Tripo',
  params: { image: { url: at('mine.png') }, model_url: at('before.glb') },
  input_files: [at('mine.png')],
  result_url: at('out/a%20robot.obj?key=1'), min_result_url: at('small.webp'), thumbnail_url: at('still.png'), icon: at('tripo.png'),
  results: { page: at('about.html'), model_urls: { obj: at('out/a%20robot.obj?key=2'), glb: at('robot.glb?key=3'), usdz: '' } },
  texture_urls: [{ base_color: at('base_color.png?key=4') }], output: at('all.zip'), result_text: 'see robot.glb', outputs: [at('old.fbx').replace('https', 'http')],
})

it('gives every file of a 3D model under the name it has there, and nothing it was made from', async () => {
  const { higgsfield } = await connected(SEVERAL)
  const following = { signal: new AbortController().signal, held: () => {} }
  expect(await higgsfield.follow(JOB, order(), following)).toEqual({ seed: 0, src: [
    { name: 'a robot.obj', src: at('out/a%20robot.obj?key=1') }, { name: 'robot.glb', src: at('robot.glb?key=3') },
    { name: 'base_color.png', src: at('base_color.png?key=4') }, { name: 'all.zip', src: at('all.zip') },
  ] })
  // Of everything else it is one file.
  expect(await higgsfield.follow(JOB, order({}, 'z_image', 'image'), following)).toEqual({ seed: 0, src: at('out/a%20robot.obj?key=1') })
})

it('takes the one file that is named, whatever its address looks like', async () => {
  const { cli, higgsfield } = await connected({})
  const following = { signal: new AbortController().signal, held: () => {} }
  for (const [address, name] of [[at('7f3a?download=1'), '7f3a'], [at(''), 'model'], [at('%E0%A4%A.glb'), '%E0%A4%A.glb'], ['nonsense', 'model']] as const) {
    await cli.answer('generate get', job({ result_url: address }))
    expect(await higgsfield.follow(JOB, order(), following)).toEqual({ seed: 0, src: [{ name, src: address }] })
  }
  await cli.answer('generate get', job({ result: { file: at('robot.fbx') } }))
  expect(await higgsfield.follow(JOB, order(), following)).toEqual({ seed: 0, src: [{ name: 'robot.fbx', src: at('robot.fbx') }] })
})

it.each<[string, Answer, string, string]>([
  ['the one that is shown', SEVERAL, 'Robot/robot.glb', at('robot.glb?key=3')],
  ['the one that is shown, whichever of them the app would choose by its name', SEVERAL, 'Robot 2/a robot.obj', at('out/a%20robot.obj?key=1')],
  ['the only one, also if its address does not say what it is', job({ result_url: at('7f3a?key=1') }), 'Robot.glb', at('7f3a?key=1')],
  ['one that got its ending by what is in it', job({ result_url: at('7f3a'), outputs: [at('robot.obj')] }), 'Robot/7f3a.glb', at('7f3a')],
  ['one whose ending said nothing', job({ result_url: at('out.bin'), outputs: [at('robot.obj')] }), 'Robot/out.glb', at('out.bin')],
])('says where a model is now: %s', async (_what, answer, shown, address) => {
  const { cli, higgsfield } = await connected(answer)
  expect(await higgsfield.addressOf(JOB, shown)).toBe(address)
  expect(await cli.calls()).toEqual([['generate', 'get', JOB, '--json']])
})

it.each<[string, Answer, string]>([
  ['there is only an archive', job({ result_url: at('all.zip?key=1') }), 'It has it only in an archive, which no Model takes.'],
  ['the address is not safe', job({ result_url: 'http://example.com/robot.glb' }), 'It gave no address that is safe.'],
  ['there is none', job({}), 'It gave no address that is safe.'],
  ['none of several is called like the one that is shown', job({ result_url: at('one.glb'), outputs: [at('two.glb')] }), 'HiggsFlow cannot tell which of the files it has there is the one you see.'],
  ['two of them are', job({ result_url: at('a/robot.glb'), outputs: [at('b/robot.glb')] }), 'HiggsFlow cannot tell which of the files it has there is the one you see.'],
  ['the Job is gone', { exit: 3, stderr: 'Error: Job not found\n' }, 'Higgsfield does not find it. It may belong to another account or workspace.'],
  ['there is no connection', noNetwork, 'No connection to Higgsfield.'],
  ['nobody is signed in', signedOut, 'Signed out of Higgsfield.'],
])('says why it does not know where a model is when %s, without an address', async (_what, answer, says) => {
  const { higgsfield } = await connected(answer)
  await expect(higgsfield.addressOf(JOB, 'Robot/robot.glb')).rejects.toEqual(new Refusal(says))
})

it('sends the address of a model, and asks for the price without one', async () => {
  const { cli, higgsfield } = await connected({})
  await cli.answer('generate create', { json: [JOB] })
  const files: FilesOfOrder = new Map([['robot', { id: JOB, uploaded: false, address: at('robot.glb?key=1&for=me') }]])
  await higgsfield.send(order({ model_url: 'robot', height_meters: 1.7 }), files)
  expect(await higgsfield.price(order({ model_url: 'robot' }), async () => null)).toEqual({ credits: 5 })
  expect(await cli.calls()).toEqual([
    ['generate', 'create', '3d_rigging', '--model_url', at('robot.glb?key=1&for=me'), '--height_meters', '1.7', '--json'],
    ['generate', 'cost', '3d_rigging', '--model_url', '00000000-0000-4000-8000-000000000000', '--json'],
  ])
})
