import { expect, it, vi } from 'vitest'
import { Refusal } from '../../src/core'
import type { Price } from '../../src/shared/credits'
import { newProject, NOON, openTestCore, refused, testGenerator, USER } from './helper'

it('gives a price also while something is missing on the Node, if Higgsfield names one, and else says what is missing', async () => {
  const fake = testGenerator()
  fake.answers.price = async ({ settings }) => {
    if (Array.isArray(settings.image_references) && !settings.image_references.length) throw new Refusal('Missing required params: image_references')
    return { credits: 0.15 }
  }
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  await film.act('change_variants', { id: scene, variants: 2 })
  expect(await core.price(scene, { unfinished: true })).toEqual({ credits: 0.3 })
  // Whoever wants to generate hears what is missing.
  expect(await core.price(scene)).toEqual({ unknown: 'Write a prompt or link a text.' })

  const anna = await film.add('image', 'Anna')
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  await film.act('choose_model', { id: scene, modelId: 'seedance_2_0' })
  expect(await core.price(scene, { unfinished: true })).toEqual({ unknown: expect.stringContaining('Keep a result in "Anna" first.') })
  // What is wrong with Higgsfield is the reason, whatever is missing too.
  const signedOut = { unknown: 'Signed out of Higgsfield.', problem: 'signed-out' } as const
  fake.answers.price = async () => signedOut
  expect(await core.price(scene, { unfinished: true })).toEqual(signedOut)
})

it('remembers a price by the Model and everything that was sent, for an hour, and not that there was none', async () => {
  const fake = testGenerator()
  let now = NOON
  const core = await openTestCore(undefined, { generator: fake.generator, now: () => now })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'red coat')]
  const NOT_NOW = { unknown: 'No connection to Higgsfield.' }
  fake.answers.price = async () => NOT_NOW
  expect(await core.price(anna)).toEqual(NOT_NOW)
  fake.answers.price = async () => ({ credits: 2 })
  // The name of the Node is not sent, and variants are Jobs of their own.
  for (const id of [anna, max]) expect(await core.price(id)).toEqual({ credits: 2 })
  await film.act('change_variants', { id: max, variants: 4 })
  expect(await core.price(max)).toEqual({ credits: 8 })
  expect(fake.asked).toHaveLength(2)

  await film.act('write_text', { id: max, text: 'blue coat' })
  await core.price(max)
  await film.act('change_setting', { id: max, name: 'quality', value: 'high' })
  await core.price(max)
  await film.act('choose_model', { id: max, modelId: 'z_image' })
  await core.price(max)
  expect(fake.asked).toHaveLength(5)
  await core.price(anna)
  expect(fake.asked).toHaveLength(5)

  // Another workspace can have another plan.
  core.forgetPrices()
  await core.price(anna)
  expect(fake.asked).toHaveLength(6)
  now += 61 * 60_000
  await core.price(anna)
  expect(fake.asked).toHaveLength(7)
})

it('asks again when Generate is pressed, whatever it remembers, and remembers the new number', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  expect(await core.price(anna)).toEqual({ credits: 2 })
  fake.answers.price = async () => ({ credits: 3 })
  expect(await core.price(anna)).toEqual({ credits: 2 })
  expect(await refused(core, 'generate', { id: anna, credits: 2 })).toBe('"Anna" takes 3 credits now, not 2. Nothing was sent.')
  expect(await core.price(anna)).toEqual({ credits: 3 })
  expect(fake.asked).toHaveLength(2)
  // Nobody agreed to a number that was not known.
  expect(await refused(core, 'generate', { id: anna, credits: 0 }))
    .toBe('"Anna" takes 3 credits, which was not known before. Nothing was sent. Generate again if that is fine.')
})

it('has a few prices asked for at once, the same one only once, and first the one for which Generate was pressed', async () => {
  const fake = testGenerator()
  const waiting: { prompt: unknown; answer: (price: Price) => void }[] = []
  fake.answers.price = ({ settings: { prompt } }) => new Promise((answer) => { waiting.push({ prompt, answer }) })
  const answerNext = async () => {
    await vi.waitFor(() => expect(waiting).not.toEqual([]))
    waiting.shift()!.answer({ credits: 2 })
  }
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const ids: string[] = []
  for (const text of ['a', 'b', 'c', 'd', 'e', 'f']) ids.push(await film.add('image', text.toUpperCase(), text))
  // One after the other, so that the order is known.
  const prices: Promise<Price>[] = []
  for (const id of ids) prices.push(core.price(id), core.price(id))
  await vi.waitFor(() => expect(waiting).toHaveLength(4))
  const pressed = film.generate(ids[5]!)
  // Pressing waits for its turn in the database, and what was asked before is still waiting.
  await film.act('rename_node', { id: ids[0]!, name: 'Anna' })
  expect(waiting.map(({ prompt }) => prompt)).toEqual(['a', 'b', 'c', 'd'])
  await answerNext()
  await vi.waitFor(() => expect(waiting.map(({ prompt }) => prompt)).toEqual(['b', 'c', 'd', 'f']))
  for (let left = 5; left > 0; left--) await answerNext()
  await pressed
  expect(await Promise.all(prices)).toEqual(Array(12).fill({ credits: 2 }))
  expect(fake.asked).toHaveLength(6)
})

it('says before it sends anything that too few Credits are left, also for Runs that are started together', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'a'), await film.add('image', 'Max', 'b')]
  await film.act('change_variants', { id: anna, variants: 3 })
  fake.answers.left = async () => 5.999
  expect(await refused(core, 'generate', { id: anna, credits: 6 })).toBe('"Anna" takes 6 credits, but you have only 5.99 credits left for it. Nothing was sent.')
  const both = [anna, max].map((id) => ({ action: 'generate', input: { id, credits: 6 } }))
  fake.answers.left = async () => 7
  expect(await core.runTogether(USER, both)).toMatchObject({
    ok: false, reason: '"Max" takes 2 credits, but you have only 1 credit left for it. Nothing was sent.',
  })
  expect([(await core.snapshot()).rows.runs, fake.sent]).toEqual([[], []])
  // It is enough to the last one.
  fake.answers.left = async () => 8
  expect(await core.runTogether(USER, both)).toMatchObject({ ok: true })
})

it('counts what others will take that Higgsfield has not taken off yet, and nothing twice', async () => {
  let now = NOON
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator, now: () => now })
  const film = await newProject(core)
  const [anna, max, tram] = await Promise.all(['Anna', 'Max', 'Tram'].map((name) => film.add('image', name, name)))
  for (const id of [anna!, max!, tram!]) await film.act('change_variants', { id, variants: 3 })
  const statesOf = async (nodeId: string) => {
    const { runs, jobs } = (await core.snapshot()).rows
    return jobs.filter(({ runId }) => runs.find(({ id }) => id === runId)!.nodeId === nodeId).map(({ state }) => state)
  }
  fake.answers.left = async () => 8
  const accept: (() => void)[] = []
  fake.answers.send = () => new Promise((resolve) => { accept.push(() => resolve(`job-${accept.length} ${crypto.randomUUID()}`)) })
  await film.generate(anna!)
  const tooFew = '"Max" takes 6 credits, but you have only 2 credits left for it. Nothing was sent.'
  expect(await refused(core, 'generate', { id: max, credits: 6 })).toBe(tooFew)
  await expect.poll(() => accept).toHaveLength(3)
  expect(await refused(core, 'generate', { id: max, credits: 6 })).toBe(tooFew)
  // Once Higgsfield has them, what it says is left is without them.
  for (const one of accept) one()
  await expect.poll(() => statesOf(anna!)).toEqual(Array(3).fill('accepted'))
  now += 1000
  // Unless they were sent only after it was asked.
  fake.answers.send = async () => crypto.randomUUID()
  fake.answers.left = async () => {
    now += 1000
    fake.answers.left = async () => 8
    for (let each = 0; each < 3; each++) await fake.finish('Anna')
    await film.generate(tram!)
    await expect.poll(() => statesOf(tram!)).toEqual(Array(3).fill('accepted'))
    return 8
  }
  expect(await refused(core, 'generate', { id: max, credits: 6 })).toBe(tooFew)
  now += 1000
  await film.generate(max!, 6)
})

it('leaves it to Higgsfield when it is not known how many Credits are left', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'a'), await film.add('image', 'Max', 'b')]
  fake.answers.left = async () => null
  await film.generate(anna)
  fake.answers.left = () => Promise.reject(new Error('exit 3'))
  await film.generate(max)
  await expect.poll(() => fake.sent.length).toBe(2)
})
