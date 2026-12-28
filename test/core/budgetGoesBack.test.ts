import { cp } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { Refusal } from '../../src/core'
import { left } from './asking'
import { accepted, AGENT, emptyFolder, newDataFolder, newProject, openTestCore, testGenerator } from './helper'

it('gives back to the Budget what was never sent, and nothing of what Higgsfield may have taken', async () => {
  const noted = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  let free = 1e12
  const core = await openTestCore(undefined, { generator: fake.generator, freeSpace: async () => free })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  await film.act('change_variants', { id: anna, variants: 3 })
  await film.act('set_budget', { id: film.id, credits: 10 })
  // One arrives, one fails later, and of one nobody knows whether it was taken.
  const answers = [async () => 'one', async () => 'two', () => Promise.reject(new Error('The connection was lost'))]
  fake.answers.send = () => answers.shift()!()
  await accepted(core, 'generate', { id: anna, credits: 6 }, AGENT)
  await fake.finish('Anna')
  await fake.fail('Anna', new Refusal('Higgsfield could not make it.'))
  await expect.poll(async () => (await core.snapshot()).rows.jobs.map(({ state }) => state).toSorted()).toEqual(['arrived', 'failed', 'unclear'])
  expect(await left(core, film.id)).toBe(4)

  // This one cannot be saved as being sent, so it never is.
  const stop = core.onChange(({ written }) => { if (written.some(({ table }) => table === 'runs')) free = 0 })
  noted.mockClear()
  await accepted(core, 'generate', { id: max, credits: 2 }, AGENT)
  stop()
  // Neither that nor its end can be saved. Until it is, it counts.
  await vi.waitFor(() => expect(noted).toHaveBeenCalledTimes(2), { timeout: 20_000 })
  expect(await left(core, film.id)).toBe(2)
  free = 1e12
  await expect.poll(() => left(core, film.id), { timeout: 20_000 }).toBe(4)
  expect(fake.sent).toHaveLength(3)
  noted.mockRestore()
})

it('gives back after a crash what was not sent before it', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  /** Nothing is saved while the folder is copied as the crash leaves it. */
  let crashing: Promise<void> | undefined
  const core = await openTestCore(folder, { generator: fake.generator, freeSpace: async () => { await crashing; return 1e12 } })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  await film.act('set_budget', { id: film.id, credits: 10 })
  // The answer to this one does not come.
  fake.answers.send = () => new Promise(() => {})
  await accepted(core, 'generate', { id: anna, credits: 2 }, AGENT)
  await expect.poll(() => fake.sent.length).toBe(1)
  const crashed = await emptyFolder()
  core.onChange(({ written }) => { if (written.some(({ table }) => table === 'runs')) crashing ??= cp(folder, crashed, { recursive: true }) })
  await accepted(core, 'generate', { id: max, credits: 2 }, AGENT)
  expect(await left(core, film.id)).toBe(6)
  await crashing

  const again = await openTestCore(crashed, { generator: testGenerator().generator })
  expect((await again.snapshot()).rows.jobs.map(({ sentAt }) => sentAt === null)).toEqual([false, true])
  expect(await left(again, film.id)).toBe(8)
})
