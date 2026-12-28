import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Order } from '../../src/core'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import {
  longerThan, noEstimate, noNetwork, noNetworkElsewhere, noWorkspace, notPassedOn, outOfRange, serverBroken, signedOut, unknownFile,
} from '../standIn/failures'

/** How the app asks Higgsfield for Credits, on a stand-in for the CLI. */
async function connected(limit?: number) {
  const cli = await standIn(await emptyFolder())
  const higgsfield = higgsfieldCli(cli, limit)
  // Higgsfield has none of the files yet. `uploading.test.ts` is about those it has.
  return { cli, higgsfield: { ...higgsfield, price: (order: Order) => higgsfield.price(order, async () => null) } }
}

const order = (settings: Record<string, unknown>, id = 'z_image'): Order =>
  ({ model: { id, name: 'Any', kind: 'image' }, settings, name: 'Anna' })
/** The id of a Result in the app. */
const RESULT = '00000000-0000-4000-8000-0000000000f1'
/** The id of no file, in place of one that Higgsfield does not have. */
const NO_FILE = '00000000-0000-4000-8000-000000000000'

it('asks what one Job takes, with every value as text that no shell and no flag gets hold of', async () => {
  const { cli, higgsfield } = await connected()
  expect(await higgsfield.price(order({ prompt: '--help "$HOME"\n; ls', aspect_ratio: '1:1', duration: 5, sound: false, seed: null, preset_id: '', tags: [] })))
    .toEqual({ credits: 0.15 })
  expect(await cli.calls()).toEqual([
    ['generate', 'cost', 'z_image', '--prompt', '--help "$HOME"\n; ls', '--aspect_ratio', '1:1', '--duration', '5', '--sound', 'false', '--json'],
  ])
  // Without a text, too: most Models take the same whatever it says.
  await higgsfield.price(order({ prompt: '' }))
  expect((await cli.calls()).at(-1)).toEqual(['generate', 'cost', 'z_image', '--prompt', '', '--json'])
})

it('never names a file of the user, which the CLI would send to Higgsfield', async () => {
  const { cli, higgsfield } = await connected()
  // What is in a Port stands for a file that Higgsfield may not have yet.
  expect(await higgsfield.price(order({ prompt: 'fox', image_references: [RESULT, RESULT], start_image: RESULT, end_image: null, audio_references: [] }, 'seedance_2_0')))
    .toEqual({ credits: 22.5 })
  // The real CLI, and the stand-in, would open the file `anna walks`.
  expect(await higgsfield.price(order({ prompt: '@anna walks', dialogue: ['@max stops'] }))).toEqual({ credits: 0.15 })
  const asked = await cli.calls()
  expect(asked).toEqual([
    ['generate', 'cost', 'seedance_2_0', '--prompt', 'fox', '--image_references', NO_FILE, '--image_references', NO_FILE, '--start_image', NO_FILE, '--json'],
    ['generate', 'cost', 'z_image', '--prompt', ' @anna walks', '--dialogue', '["@max stops"]', '--json'],
  ])

  // For a few Ports the CLI does not find out by itself that an id stands for a file.
  const file = { id: NO_FILE }
  await higgsfield.price(order({ input_video: RESULT, location_image: RESULT, character_images: [RESULT, RESULT], video: RESULT }))
  expect((await cli.calls()).at(-1)!.slice(3)).toEqual([
    '--input_video', JSON.stringify(file), '--location_image', JSON.stringify(file), '--character_images', JSON.stringify([file, file]), '--video', NO_FILE, '--json',
  ])
  await higgsfield.price(order({ input_video: null, character_images: [] }))
  expect((await cli.calls()).at(-1)!.slice(3)).toEqual(['--json'])

  // A setting is only text. If it happens to be a file, for example in a Project that somebody else made, the CLI is not even asked.
  const secret = join(await emptyFolder(), 'secret.png')
  await writeFile(secret, 'secret')
  for (const value of [secret, '~/secret.png', `file://${secret}`]) {
    expect(await higgsfield.price(order({ prompt: 'fox', style: value }))).toEqual({
      unknown: `"style" names a file on this Mac, which Higgsfield’s CLI would send to Higgsfield. Change it.`,
    })
  }
  // The voice of a Node is as little to be trusted, also beside each text of a dialogue.
  const line = { text: 'fox', voice_id: secret, voice_type: 'preset' }
  expect(await higgsfield.price(order({ dialogue: [line] }))).toMatchObject({ unknown: expect.stringContaining('names a file on this Mac') })
  expect(await higgsfield.price(order({ prompt: 'fox', voice_id: secret, voice_type: 'preset' }))).toMatchObject({ unknown: expect.stringContaining('names a file on this Mac') })
  expect(await cli.calls()).toHaveLength(asked.length + 2)
  // A text may name one: it is never opened.
  expect(await higgsfield.price(order({ prompt: secret, dialogue: [{ ...line, text: secret, voice_id: RESULT }] }))).toEqual({ credits: 0.15 })
  expect(await cli.calls()).toHaveLength(asked.length + 3)
})

it('keeps a text a text, where the CLI would read a number, a yes or a list', async () => {
  const { cli, higgsfield } = await connected()
  const sent = async (prompt: string) => {
    expect(await higgsfield.price(order({ prompt }))).toEqual({ credits: 0.15 })
    return (await cli.calls()).at(-1)![4]
  }
  // All of these the real CLI refuses, or takes for no text at all.
  for (const word of ['42', '-5', '+5', '.5', '1e3', '1_000', 'NaN', 'inf', 'true', 'null']) expect(await sent(word)).toBe(` ${word}`)
  // Here a space does not help. This sign is not shown.
  for (const json of ['{"scene": "fox"}', ' [1, 2]\n']) expect(await sent(json)).toBe(`\u200b${json}`)
  for (const text of ['fox', '42 foxes', '{fox} runs', '"fox"', 'nanny']) expect(await sent(text)).toBe(text)
})

it('says why there is no price: what is wrong with Higgsfield in the words of the app, else in those of Higgsfield', async () => {
  const { cli, higgsfield } = await connected(2000)
  const reason = async (answer: Answer, settings: Record<string, unknown> = { prompt: 'fox' }) => {
    await cli.answer('generate cost', answer)
    await cli.answer('generate cost z_image', answer)
    return higgsfield.price(order(settings))
  }
  expect(await reason(signedOut)).toEqual({ unknown: 'Signed out of Higgsfield.', problem: 'signed-out' })
  expect(await reason(noNetwork)).toEqual({ unknown: 'No connection to Higgsfield.', problem: 'no-connection' })
  expect(await reason(noWorkspace)).toEqual({ unknown: 'No workspace chosen.', problem: 'no-workspace' })
  expect(await reason(outOfRange)).toEqual({ unknown: 'duration: Input should be less than or equal to 15' })
  expect(await reason({ hangs: true })).toEqual({ unknown: 'Higgsfield’s CLI did not answer in time.' })
  for (const json of [{ credits: -1 }, { credits: '0.15' }, { price: 0.15 }]) {
    expect(await reason({ json })).toEqual({ unknown: 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.' })
  }
  // Some Models look into the file before they name a price.
  expect(await reason(serverBroken, { prompt: 'fox', video_references: [RESULT] })).toEqual({
    unknown: 'Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error. It may need the files themselves, which HiggsFlow does not send only to ask.',
  })
  expect(await reason(unknownFile('Video input'), { prompt: 'fox', video_references: [RESULT] })).toEqual({
    unknown: 'Higgsfield names no price for this model before it has the files, and HiggsFlow does not send yours only to ask. With what Higgsfield generated itself it works.',
  })
  // Two that no price can be had for, whatever is on the Node.
  expect(await reason(noEstimate, { video_references: [RESULT] })).toEqual({ unknown: 'Higgsfield names no price for this model, and without one HiggsFlow does not generate.' })
  expect(await reason(notPassedOn, { prompt: 'fox', resolution: '768' })).toEqual({ unknown: 'Higgsfield’s CLI cannot pass on "resolution" to this model, so it cannot be used. Choose another model.' })
  await cli.remove()
  expect(await higgsfield.price(order({ prompt: 'fox' }))).toEqual({ unknown: 'Higgsfield’s CLI is missing.', problem: 'no-cli' })
})

it('says by how much a text is too long when only the server knows how much fits', async () => {
  const { cli, higgsfield } = await connected()
  const reason = async (answer: Answer, settings: Record<string, unknown>) => {
    await cli.answer('generate cost', answer)
    return higgsfield.price(order(settings, 'seed_audio'))
  }
  // Counted as the server does: a smiley is one character.
  expect(await reason(longerThan(2048), { prompt: '😀'.repeat(3000) })).toEqual({
    unknown: 'The full text is 952 characters too long: it has 3,000, and 2,048 is the most Any takes.',
  })
  const line = { text: 'x'.repeat(10_001), voice_id: RESULT, voice_type: 'preset' }
  expect(await reason(longerThan(10_000, 'dialogue.0.text'), { dialogue: [line] })).toEqual({
    unknown: 'The full text is 1 character too long: it has 10,001, and 10,000 is the most Any takes.',
  })
  // Whatever else it says stays in its words.
  expect(await reason(longerThan(100, 'instruction'), { prompt: 'fox', instruction: 'x'.repeat(101) })).toEqual({ unknown: 'instruction: String should have at most 100 characters' })
  expect(await reason(longerThan(100), { prompt: 'fox' })).toEqual({ unknown: 'prompt: String should have at most 100 characters' })
})

it('takes nothing for a price when Higgsfield says so, as for generations a plan has for free', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate cost z_image', { json: { credits: 0 } })
  expect(await higgsfield.price(order({ prompt: 'fox' }))).toEqual({ credits: 0 })
})

it('knows the Credits left in the chosen workspace, or that Higgsfield did not say', async () => {
  const { cli, higgsfield } = await connected()
  expect(await higgsfield.creditsLeft()).toBe(1200)
  expect((await higgsfield.state()).workspaces.map(({ credits }) => credits)).toEqual([1200, 7.5])
  const workspace = { id: RESULT, name: 'Studio', plan_type: 'team', is_selected: true }
  for (const json of [[workspace], [{ ...workspace, credits: 'many' }], [{ ...workspace, credits: 5, is_selected: false }], []]) {
    await cli.answer('workspace list', { json })
    expect(await higgsfield.creditsLeft()).toBeNull()
  }
  await cli.answer('workspace list', noNetworkElsewhere)
  await expect(higgsfield.creditsLeft()).rejects.toThrow()
})
