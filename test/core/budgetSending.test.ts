import { beforeEach, expect, it, vi } from 'vitest'
import { Refusal, Unclear, type Core, type CoreOptions } from '../../src/core'
import { left, waits } from './asking'
import { AGENT, emptyFolder, newDataFolder, newProject, NOON, openTestCore, testGenerator } from './helper'
import { scene, slowUpload, statesOf } from './uploads'

/** What becomes of the Budget while Jobs wait for their turn, are sent, or are not sent any more. At most four are on their way at once. */

const CODEX = { ...AGENT, name: 'Codex' }
beforeEach(() => {
  const noted = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => noted.mockRestore()
})

/** A Project with a Budget and a Node for each name, each of which asks for two Results and takes 4 Credits. */
async function film(names: string[], credits: number, options: CoreOptions & { practice?: true } = {}) {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const { practice, ...others } = options
  const core = await openTestCore(folder, { generator: { ...fake.generator, practice }, ...others })
  const project = await newProject(core)
  const nodes: string[] = []
  for (const name of names) {
    const id = await project.add('image', name, 'in the rain')
    await project.act('change_variants', { id, variants: 2 })
    nodes.push(id)
  }
  await project.act('set_budget', { id: project.id, credits })
  return {
    ...project, folder, fake, core, nodes,
    generate: (id: string, agent = AGENT) => core.run(agent, 'generate', { id, credits: 4 }),
    left: (from = core) => left(from, project.id),
    sent: () => fake.sent.map(({ name }) => name),
  }
}
const states = async (core: Core) => (await core.snapshot()).rows.jobs.map(({ state }) => state).toSorted()

it('counts what waits for its turn like what was sent, so that two Agents never take more than there is', async () => {
  const { core, fake, nodes, generate, ...project } = await film(['Anna', 'Max', 'Tram', 'Rain'], 14)
  const outcomes = await Promise.all(nodes.map((id, index) => generate(id, [AGENT, CODEX][index % 2])))
  const [asked] = outcomes.filter(({ ok }) => !ok).map(waits)
  expect(outcomes.filter(({ ok }) => ok)).toHaveLength(3)
  await expect.poll(() => states(core)).toEqual([...Array(4).fill('accepted'), 'waiting', 'waiting'])
  expect(await project.left()).toBe(2)

  // The others go out as soon as there are places. That takes nothing more.
  for (const name of project.sent().slice(0, 2)) await fake.finish(name)
  await expect.poll(() => states(core)).toEqual([...Array(4).fill('accepted'), 'arrived', 'arrived'])
  expect(await project.left()).toBe(2)
  expect(core.approvals()).toMatchObject([{ id: asked!.id, credits: 4 }])
})

it('counts a Run whose files are being uploaded, so that no other Agent takes its Credits, and gives them back if it is not sent', async () => {
  const { fake, core, film: project, id, folder } = await scene()
  slowUpload(fake)
  const max = await project.add('image', 'Max', 'at night')
  await project.act('set_budget', { id: project.id, credits: 3 })
  expect(await core.run(AGENT, 'generate', { id, credits: 2 })).toMatchObject({ ok: true })
  await expect.poll(() => statesOf(core)).toEqual(['uploading'])
  expect(await left(core, project.id)).toBe(1)
  expect(waits(await core.run(CODEX, 'generate', { id: max, credits: 2 }))).toMatchObject({ credits: 2 })
  await core.close()
  expect(await left(await openTestCore(folder), project.id)).toBe(3)
  expect(fake.sent).toEqual([])
})

it('gives back what Higgsfield refused, and nothing of what it may have taken', async () => {
  const { core, fake, nodes: [anna, max], generate, ...project } = await film(['Anna', 'Max'], 4)
  fake.answers.send = () => Promise.reject(new Refusal('You are signed out of Higgsfield.'))
  await generate(anna!)
  await expect.poll(() => states(core)).toEqual(['failed', 'failed'])
  expect(await project.left()).toBe(4)

  // It can be used for something else.
  const answers = [() => Promise.reject(new Unclear('The connection was lost.')), async () => 'one']
  fake.answers.send = () => answers.shift()!()
  expect(await generate(max!, CODEX)).toMatchObject({ ok: true })
  await fake.fail('Max', new Refusal('Higgsfield could not make it.'))
  await expect.poll(() => states(core)).toEqual(['failed', 'failed', 'failed', 'unclear'])
  expect(await project.left()).toBe(0)
})

it('gives back what is not sent because it takes more by its turn, or nobody knows how much', async () => {
  let now = NOON
  const { core, fake, nodes, generate, ...project } = await film(['Anna', 'Max', 'Tram', 'Rain'], 16, { now: () => now })
  for (const id of nodes) await generate(id)
  await expect.poll(() => states(core)).toEqual([...Array(4).fill('accepted'), ...Array(4).fill('waiting')])
  expect(await project.left()).toBe(0)

  now += 30 * 60_000
  fake.answers.price = async ({ name }) => (name === 'Tram' ? { credits: 3 } : { unknown: 'No connection to Higgsfield.' })
  await fake.finish('Anna')
  await expect.poll(() => states(core)).toEqual([...Array(3).fill('accepted'), 'arrived', ...Array(4).fill('failed')])
  expect(project.sent()).toEqual(['Anna', 'Anna', 'Max', 'Max'])
  expect(await project.left()).toBe(8)
})

it('gives back what is not sent because the disk has no room for it', async () => {
  const filesFolder = await emptyFolder()
  const { core, nodes: [anna], generate, ...project } = await film(['Anna'], 10, {
    filesFolder, freeSpace: async (path) => (path === filesFolder ? 80e6 : 1e12),
  })
  await generate(anna!)
  await expect.poll(() => states(core)).toEqual(['failed', 'failed'])
  expect([await project.left(), project.sent()]).toEqual([10, []])
})

/** Three Runs of an Agent, of which Higgsfield took three Jobs, one is being sent, and two wait for their turn. */
async function amidSending(practice?: true) {
  const project = await film(['Anna', 'Max', 'Tram'], 20, { practice })
  const last = Promise.withResolvers<string>()
  const answers = [async () => 'one', async () => 'two', async () => 'three', () => last.promise]
  project.fake.answers.send = () => answers.shift()?.() ?? Promise.resolve('later')
  for (const id of project.nodes) await project.generate(id)
  await expect.poll(() => states(project.core)).toEqual(['accepted', 'accepted', 'accepted', 'sending', 'waiting', 'waiting'])
  expect(await project.left()).toBe(8)
  return { ...project, last }
}

it('gives back what was not sent before a restart, and goes on counting what goes on after it', async () => {
  const { core, folder, last, ...project } = await amidSending()
  const idle = core.idle(new AbortController().signal)
  last.reject(new Unclear('The connection was lost.'))
  await idle
  // It may still be called off, so those that are held back count.
  expect(await states(core)).toEqual(['accepted', 'accepted', 'accepted', 'unclear', 'waiting', 'waiting'])
  expect(await project.left()).toBe(8)
  await core.close()

  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  expect(await states(again)).toEqual(['accepted', 'accepted', 'accepted', 'failed', 'failed', 'unclear'])
  expect(await project.left(again)).toBe(12)
  await next.finish('Anna')
  await next.fail('Anna', new Refusal('Higgsfield could not make it.'))
  await expect.poll(() => states(again)).toEqual(['accepted', 'arrived', 'failed', 'failed', 'failed', 'unclear'])
  expect(await project.left(again)).toBe(12)
  // What was given back can be spent, and no more than that.
  expect(await again.run(CODEX, 'generate', { id: project.nodes[2]!, credits: 4 })).toMatchObject({ ok: true })
  expect(await project.left(again)).toBe(8)
})

it('takes nothing twice for what goes out after a restart was called off', async () => {
  const { core, last, fake, ...project } = await amidSending()
  const calledOff = new AbortController()
  const idle = core.idle(calledOff.signal)
  last.resolve('four')
  await idle
  await fake.finish('Anna')
  await fake.finish('Anna')
  calledOff.abort()
  await expect.poll(() => project.sent()).toEqual(['Anna', 'Anna', 'Max', 'Max', 'Tram', 'Tram'])
  await expect.poll(() => states(core)).toEqual([...Array(4).fill('accepted'), 'arrived', 'arrived'])
  expect(await project.left()).toBe(8)
})

it('counts practice in the same way, also when it ends with the app', async () => {
  const { core, folder, last, ...project } = await amidSending(true)
  last.resolve('four')
  await core.close()
  const again = await openTestCore(folder, { generator: testGenerator().generator })
  expect(await states(again)).toEqual(Array(6).fill('failed'))
  expect(await project.left(again)).toBe(12)
})
