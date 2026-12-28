import { expect, it, vi } from 'vitest'
import { Refusal } from '../../src/core'
import type { Price } from '../../src/shared/credits'
import { newProject, openTestCore, refused, testGenerator, USER } from './helper'

it('starts a Run at the price that was shown, also in fractions, and refuses it with the new number when it takes more now', async () => {
  const fake = testGenerator()
  fake.answers.price = async () => ({ credits: 0.15 })
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('change_variants', { id: anna, variants: 3 })
  expect(await refused(core, 'generate', { id: anna, credits: 0.3 })).toBe('"Anna" takes 0.45 credits now, not 0.3. Nothing was sent.')
  expect((await core.snapshot()).rows).toMatchObject({ runs: [], jobs: [] })
  expect(fake.sent).toEqual([])

  await film.generate(anna, 0.45)
  expect((await core.snapshot()).rows.runs).toMatchObject([{ nodeId: anna, credits: 0.15, count: 3 }])
  await expect.poll(() => fake.sent.length).toBe(3)
})

it('takes the price of this moment when it is lower than the one that was shown', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  await film.generate(await film.add('image', 'Anna', 'red coat'), 3)
  expect((await core.snapshot()).rows.runs).toMatchObject([{ credits: 2 }])
})

it('sends nothing without a price, and says why there is none', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const answers: [() => Promise<Price>, string][] = [
    [async () => ({ unknown: 'You are signed out of Higgsfield.' }), 'You are signed out of Higgsfield.'],
    [() => Promise.reject(new Refusal('There is no workspace.')), 'There is no workspace.'],
    [() => Promise.reject(new Error('exit 3')), 'The price could not be read from Higgsfield. Check your connection and try again.'],
    [async () => ({ credits: NaN }), 'The price could not be read from Higgsfield. Check your connection and try again.'],
    [async () => ({ credits: -1 }), 'The price could not be read from Higgsfield. Check your connection and try again.'],
  ]
  for (const [answer, reason] of answers) {
    fake.answers.price = answer
    expect(await refused(core, 'generate', { id: anna, credits: 100 })).toBe(`It is not known how many credits "Anna" takes, so nothing was sent. ${reason}`)
    expect(await core.price(anna)).toEqual({ unknown: reason })
  }
  // Nor when nobody was shown one.
  expect(await refused(core, 'generate', { id: anna })).toBe('"credits" is missing.')
  expect((await core.snapshot()).rows).toMatchObject({ runs: [], jobs: [] })
  expect(fake.sent).toEqual([])
  logged.mockRestore()
})

it('says which problem with Higgsfield kept a Node from generating, unless something is missing on the Node', async () => {
  const fake = testGenerator()
  fake.answers.price = async () => ({ unknown: 'Signed out of Higgsfield.', problem: 'signed-out' })
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const empty = await film.add('image', 'Max')
  expect(await core.run(USER, 'generate', { id: anna, credits: 100 })).toEqual({
    ok: false, reason: 'It is not known how many credits "Anna" takes, so nothing was sent. Signed out of Higgsfield.', problem: 'signed-out',
  })
  expect(await core.run(USER, 'generate', { id: empty, credits: 100 })).not.toHaveProperty('problem')
})

/** Lets the test answer when it wants to. */
function later<Answer>() {
  let answer!: (answer: Answer) => void
  const promise = new Promise<Answer>((resolve) => { answer = resolve })
  return { promise, answer }
}

it('goes on with other Actions while a price is awaited, and generates what was there when Generate was pressed', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const price = later<Price>()
  fake.answers.price = () => price.promise
  const pressed = film.generate(anna)
  await vi.waitFor(() => expect(fake.asked).toHaveLength(1))
  await film.act('write_text', { id: anna, text: 'blue co' })
  await film.act('change_variants', { id: anna, variants: 4 })
  price.answer({ credits: 2 })
  await pressed
  expect((await core.snapshot()).rows).toMatchObject({ runs: [{ prompt: 'red coat', settings: { prompt: 'red coat' }, count: 1 }], jobs: [{}] })
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  expect(fake.sent.map(({ settings }) => settings.prompt)).toEqual(['red coat'])
  expect(fake.asked).toHaveLength(1)
})

it('starts one Run when Generate is pressed twice, and none when the Node is deleted before the price is there', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'a'), await film.add('image', 'Max', 'b')]
  const outcomes = await Promise.all([1, 2].map(() => core.run(USER, 'generate', { id: anna, credits: 2 })))
  expect(outcomes.map((outcome) => (outcome.ok ? 'accepted' : outcome.reason)).toSorted()).toEqual(['"Anna" is already generating.', 'accepted'])

  const price = later<Price>()
  fake.answers.price = () => price.promise
  const pressed = refused(core, 'generate', { id: max, credits: 2 })
  await vi.waitFor(() => expect(fake.asked).toHaveLength(3))
  await film.act('delete_nodes', { ids: [max] })
  price.answer({ credits: 2 })
  expect(await pressed).toBe('This Node no longer exists.')
  expect((await core.snapshot()).rows.runs).toHaveLength(1)
})

it('asks at once for the prices of all Runs that are started together, and starts all of them or none', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'a'), await film.add('image', 'Max', 'b')]
  const together = (credits: number) => core.runTogether(USER, [
    { action: 'write_text', input: { id: anna, text: 'red coat' } }, { action: 'generate', input: { id: anna, credits: 2 } },
    { action: 'generate', input: { id: max, credits } },
  ])
  const both = later<Price>()
  fake.answers.price = () => both.promise
  const asked = together(1)
  await vi.waitFor(() => expect(fake.asked.map(({ settings }) => settings.prompt)).toEqual(['red coat', 'b']))
  both.answer({ credits: 2 })
  expect(await asked).toMatchObject({ ok: false, reason: '"Max" takes 2 credits now, not 1. Nothing was sent.' })
  expect(await film.node(anna)).toMatchObject({ text: 'a' })
  expect([(await core.snapshot()).rows.runs, fake.sent]).toEqual([[], []])

  expect(await together(2)).toMatchObject({ ok: true })
  expect((await core.snapshot()).rows.runs.map(({ prompt }) => prompt)).toEqual(['red coat', 'b'])
})

it('does not wait for a price when the app quits, and sends nothing', async () => {
  const fake = testGenerator()
  fake.answers.price = () => new Promise(() => {})
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'a')
  const pressed = core.run(USER, 'generate', { id: anna, credits: 2 })
  await vi.waitFor(() => expect(fake.asked).toHaveLength(1))
  await core.close()
  expect(await pressed).toMatchObject({ ok: false, reason: 'It is not known how many credits "Anna" takes, so nothing was sent. HiggsFlow is closing.' })
  expect(fake.sent).toEqual([])
})

it('tells what a Run would take without changing anything, or what keeps the Node from generating', async () => {
  const fake = testGenerator()
  fake.answers.price = async ({ settings }) => ({ credits: settings.quality === 'high' ? 0.35 : 0.15 })
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  expect(await core.price(anna)).toEqual({ unknown: 'Write a prompt or link a text.' })
  await film.act('write_text', { id: anna, text: 'red coat' })
  await film.act('change_variants', { id: anna, variants: 3 })
  const before = await core.snapshot()
  expect(await core.price(anna)).toEqual({ credits: 0.45 })
  expect(await core.snapshot()).toEqual(before)
  await film.act('change_setting', { id: anna, name: 'quality', value: 'high' })
  expect(await core.price(anna)).toEqual({ credits: 1.05 })
  expect(await core.price(await film.add('text', 'Style'))).toEqual({ unknown: 'A Text Node cannot generate. Link it to a Node that can.' })
  expect(await core.price('gone')).toEqual({ unknown: 'This Node no longer exists.' })
  expect(fake.sent).toEqual([])
})
