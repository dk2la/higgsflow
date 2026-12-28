import { expect, it, vi } from 'vitest'
import { Refusal, type Order } from '../../src/core'
import { newDataFolder, newProject, openTestCore, testGenerator } from '../core/helper'
import { cubeGlb } from '../media/models3d'
import { recordedModel } from '../standIn'
import { enter, openTestServer, sharedCore, startIn, type FORMS } from './helper'

const { generator, answers, finish, fail, sent, followed } = testGenerator()
/** Tells the Job that is followed last what it is held up by. */
let hold = (_reason: string | null) => {}
const shared = sharedCore({ generator: { ...generator, follow(id, order, following) { hold = following.held; return generator.follow(id, order, following) } } })
type Started = Awaited<ReturnType<typeof startIn>>

/** A Project with a Node that asks for several Results. */
async function start(name: string, variants = 1) {
  const started = await startIn(shared(), name)
  const anna = await started.film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  if (variants > 1) await started.film.act('change_variants', { id: anna, variants })
  return { ...started, anna }
}
interface Run { state: string; results?: { id: string }[]; awaited?: number; notArrived?: unknown[]; more?: string }
const wait = (agent: Started['agent'], id: string, seconds?: number) => agent.read<Run>('wait_for_run', { id, ...(seconds !== undefined && { seconds }) })

it('says what generating on a Node would take, or why that is not known', async () => {
  const { film, agent, anna } = await start('Prices', 3)
  answers.price = async () => ({ credits: 0.15 })
  const node = { id: anna, name: 'Anna' }
  expect(await agent.read('read_price', { nodeId: anna })).toEqual({ node, results: 3, credits: 0.45 })
  answers.price = async () => ({ unknown: 'Sign in to Higgsfield first.' })
  shared().forgetPrices() // It would still know the one from before.
  expect(await agent.read('read_price', { nodeId: anna })).toEqual({ node, results: 3, credits: null, reason: 'Sign in to Higgsfield first.' })
  answers.price = async () => ({ credits: 2 })

  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  expect(await agent.read('read_price', { nodeId: scene })).toMatchObject({ credits: null, reason: 'Keep a result in "Anna" first. Write a prompt or link a text.' })
  const text = await film.add('text', 'Style', 'rain')
  expect(await agent.read('read_price', { nodeId: text })).toEqual({
    node: { id: text, name: 'Style' }, credits: null, reason: 'A Text Node cannot generate. Link it to a Node that can.',
  })
  expect(await agent.refused('read_price', { nodeId: 'gone' })).toBe('This Node no longer exists.')
  expect(sent).toEqual([])
})

it.each<keyof typeof FORMS>(['2026-07-28', '2025-06-18'])('lets an Agent wait until a Run is over, which speaks %s', async (form) => {
  const { core, film, anna } = await start(`Waiting ${form}`, 2)
  const server = await openTestServer(core)
  const agent = await enter(server, (await server.connect('Codex')).secret, form)
  await film.generate(anna)
  const { run } = await agent.read<{ run: string }>('read_node', { id: anna })
  const node = { id: anna, name: 'Anna' }
  expect(await wait(agent, run, 0)).toEqual({ id: run, node, state: 'running', asked: 2, awaited: 2, more: 'It is not over yet. Ask again to go on waiting.' })

  await finish('Anna')
  await expect.poll(() => film.results()).toHaveLength(1)
  const [first] = (await film.board()).results
  expect(await wait(agent, run, 0.1)).toMatchObject({ state: 'running', awaited: 1, results: [{ id: first!.id, name: 'Anna', status: 'new' }] })

  const waiting = wait(agent, run)
  // Nothing else has to wait meanwhile.
  await agent.read('list_projects')
  await finish('Anna')
  const over = await waiting
  expect(over).toEqual({ id: run, node, state: 'done', asked: 2, creditsUsed: 4, results: (await film.board()).results.map(({ id }) => ({ id, name: 'Anna', status: 'new' })) })
  expect(await wait(agent, run)).toEqual(over)
  expect(await agent.read('read_node', { id: anna })).not.toHaveProperty('run')
})

it.each<keyof typeof FORMS>(['2026-07-28', '2025-06-18'])('does not go on waiting for an Agent that is gone, which speaks %s', async (form) => {
  const { core, film, anna } = await start(`Gone ${form}`)
  await film.generate(anna)
  const run = (await core.snapshot()).rows.runs.find(({ nodeId }) => nodeId === anna)!
  let listening = 0
  const server = await openTestServer({ ...core, onChange(listener) {
    const stop = core.onChange(listener)
    listening++
    return () => { stop(); listening-- }
  } })
  const agent = await enter(server, (await server.connect('Codex')).secret, form)
  const before = listening
  const waiting = wait(agent, run.id).catch(() => 'gone')
  await expect.poll(() => listening).toBe(before + 1)
  await agent.client.close()
  expect(await waiting).toBe('gone')
  await expect.poll(() => listening).toBe(before)
  await finish('Anna')
})

it('says of each Result that did not arrive why', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { film, agent, anna } = await start('Failing', 4)
  const sending = [async () => 'one', () => Promise.reject(new Refusal('Higgsfield refused the picture.')), () => Promise.reject(new Error('No answer')), async () => 'two']
  answers.send = () => sending.shift()!()
  await film.generate(anna)
  const { run } = await agent.read<{ run: string }>('read_node', { id: anna })
  const waiting = wait(agent, run)
  await finish('Anna')
  await fail('Anna')
  const over = await waiting
  expect(over).toMatchObject({ state: 'failed', asked: 4, creditsUsed: 6, results: [{ name: 'Anna' }] })
  expect(over.notArrived).toHaveLength(3)
  expect(over.notArrived).toEqual(expect.arrayContaining([
    { state: 'failed', reason: 'Higgsfield refused the picture.', credits: 0 },
    { state: 'failed', reason: 'Why is not known.', credits: 2 },
    { state: 'unclear', reason: 'Nobody can know whether Higgsfield took it, so it counts as paid. HiggsFlow does not send it again.', credits: 2 },
  ]))
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ run, lastRun: expect.stringContaining('1 of 4 results did not arrive: Higgsfield refused the picture.') })
  logged.mockRestore()
})

it('says what holds up a Result, and what was never sent', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { film, agent, anna } = await start('Held up', 2)
  let first = true
  answers.send = async () => {
    if (!first) return 'held up'
    first = false
    throw new Refusal('Signed out of Higgsfield.')
  }
  await film.generate(anna)
  const { run } = await agent.read<{ run: string }>('read_node', { id: anna })
  // Before that nobody listens to what holds it up.
  await expect.poll(() => followed.map(({ job }) => job)).toContain('held up')
  hold('No connection to Higgsfield.')
  await expect.poll(() => wait(agent, run, 0)).toMatchObject({
    awaited: 1, heldUp: 'No connection to Higgsfield. Nothing is lost: HiggsFlow keeps trying.', notArrived: [{ state: 'failed', reason: 'Signed out of Higgsfield.' }],
  })
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ generating: 1, heldUp: 'No connection to Higgsfield. Nothing is lost: HiggsFlow keeps trying.' })
  await finish('Anna')
  expect(await wait(agent, run)).not.toHaveProperty('heldUp')
  logged.mockRestore()
})

it('says what this version cannot generate, and what it would take', async () => {
  const fake = testGenerator()
  const notYet = ({ model }: Order) => (model.kind === 'video' ? 'HiggsFlow cannot generate videos yet.' : null)
  const { film, agent, core } = await startIn(await openTestCore(undefined, { generator: { ...fake.generator, notYet } }), 'Not yet')
  const clip = await film.add('video', 'Clip', 'rain', 'kling3_0')
  expect(await agent.read('read_node', { id: clip })).toMatchObject({ problems: ['HiggsFlow cannot generate videos yet.'] })
  expect(await agent.read('read_price', { nodeId: clip })).toMatchObject({ credits: 2 })
  expect(await core.run({ kind: 'user' }, 'generate', { id: clip, credits: 100 })).toMatchObject({ ok: false, reason: 'HiggsFlow cannot generate videos yet.' })
  expect(await agent.read('read_node', { id: await film.add('image', 'Anna', 'red coat', 'z_image') })).not.toHaveProperty('problems')
  expect(fake.sent).toEqual([])
})

it('marks what was only practice, and knows a Run whose Node was deleted', async () => {
  const fake = testGenerator()
  const { film, agent } = await startIn(await openTestCore(undefined, { generator: { ...fake.generator, practice: true } }), 'Practice')
  const max = await film.add('image', 'Max', 'beard', 'z_image')
  const { id } = await film.generate(max)
  await film.act('delete_nodes', { ids: [max] })
  await fake.finish('Max')
  expect(await wait(agent, id)).toEqual({
    id, node: { id: max, name: 'Max', deleted: true }, state: 'done', asked: 1, practice: true, results: [{ id: (await film.board()).results[0]!.id, name: 'Max', status: 'trashed' }],
  })
})

it('tells why a placeholder from practice is sent nowhere', async () => {
  const folder = await newDataFolder()
  const practising = testGenerator()
  const before = await openTestCore(folder, { generator: { ...practising.generator, practice: true } })
  const film = await newProject(before)
  const [anna, rain] = [await film.add('image', 'Anna', 'red coat', 'z_image'), await film.add('image', 'Rain', 'at night', 'gpt_image_2_5')]
  await film.generate(anna)
  await practising.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await film.act('keep_result', { id: (await film.board()).results[0]!.id })
  await film.act('link', { from: anna, to: rain })
  await before.close()

  // Then the app is one that really generates.
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const server = await openTestServer(core)
  const agent = await enter(server, (await server.connect('Codex')).secret)
  const reason = '"Anna" is only a placeholder from practice, which HiggsFlow does not send to Higgsfield. Use a real one in its place.'
  expect(await agent.read('read_node', { id: rain })).toMatchObject({ problems: [reason] })
  expect(await agent.read('read_price', { nodeId: rain })).toMatchObject({ credits: null, reason })
  expect(await agent.refused('generate', { id: rain, credits: 2 })).toContain(reason)
  expect([fake.sent, fake.uploaded, core.approvals()]).toEqual([[], [], []])
})

it('tells why a 3D model of another workspace was not sent, and that this took no Credits', async () => {
  const fake = testGenerator()
  const models = ['tripo_3d', '3d_rigging'].map(recordedModel)
  const core = await openTestCore(undefined, {
    generator: fake.generator, models: { list: async () => models, get: async (id) => models.find((model) => model.id === id)! },
  })
  await core.refreshModels()
  const { film, agent } = await startIn(core, 'Bones')
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  await film.generate(robot)
  await fake.finish('Robot', [{ name: 'a.glb', src: `data:model/gltf-binary;base64,${cubeGlb().toString('base64')}` }])
  await expect.poll(() => film.results()).toEqual(['Robot: new'])
  await film.act('keep_result', { id: (await film.board()).results[0]!.id })
  const rig = await film.add('3d', 'Rig', '', '3d_rigging')
  await film.act('link', { from: robot, to: rig })
  await film.act('set_budget', { id: film.id, credits: 100 })
  fake.answers.workspace = async () => 'another'
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

  const { result: { id } } = await agent.read<{ result: { id: string } }>('generate', { id: rig, credits: 2 })
  expect(await wait(agent, id)).toMatchObject({
    state: 'failed', creditsUsed: 0,
    notArrived: [{
      state: 'failed', credits: 0,
      reason: 'It was not sent and took no Credits. "Robot.glb" is not on Higgsfield as it is here, and its CLI cannot upload 3D models. Use one that was generated in this workspace.',
    }],
  })
  expect(await agent.read('read_price', { nodeId: rig })).toMatchObject({ credits: 2, budgetLeft: 100 })
  expect(fake.sent).toHaveLength(1)
  logged.mockRestore()
})

it('waits for 45 seconds at most, and refuses a Run that is not there', async () => {
  const { agent } = await start('Refusals')
  expect(await agent.refused('wait_for_run', { id: 'gone' })).toBe('There is no such Run.')
  expect(await agent.refused('wait_for_run', { id: 'gone', seconds: 46 })).toBe('Wait for 45 seconds at most, and then ask again.')
  expect(await agent.refused('wait_for_run', { id: 'gone', seconds: -1 })).toBe('Give the seconds to wait, or 0 for none.')
})
