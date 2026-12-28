import { expect, it, vi } from 'vitest'
import { Refusal, type Order } from '../../src/core'
import { openTestCore, testGenerator } from '../core/helper'
import { enter, openTestServer, sharedCore, startIn, type FORMS } from './helper'

const { generator, answers, finish, fail, sent } = testGenerator()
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
  await vi.waitFor(async () => expect(await film.results()).toHaveLength(1))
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
  await vi.waitFor(() => expect(listening).toBe(before + 1))
  await agent.client.close()
  expect(await waiting).toBe('gone')
  await vi.waitFor(() => expect(listening).toBe(before))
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
  expect(over).toMatchObject({ state: 'failed', asked: 4, creditsUsed: 8, results: [{ name: 'Anna' }] })
  expect(over.notArrived).toHaveLength(3)
  expect(over.notArrived).toEqual(expect.arrayContaining([
    { state: 'failed', reason: 'Higgsfield refused the picture.' },
    { state: 'failed', reason: 'Why is not known.' },
    { state: 'unclear', reason: 'Nobody can know whether Higgsfield took it, so it counts as paid. HiggsFlow does not send it again.' },
  ]))
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ run, lastRun: expect.stringContaining('1 of 4 results did not arrive: Higgsfield refused the picture.') })
  logged.mockRestore()
})

it('says what holds up a Result, and what was never sent', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { film, agent, anna } = await start('Held up', 2)
  let first = true
  answers.send = async () => {
    if (!first) return 'one'
    first = false
    throw new Refusal('Signed out of Higgsfield.')
  }
  const core = shared()
  await film.generate(anna)
  const { run } = await agent.read<{ run: string }>('read_node', { id: anna })
  await vi.waitFor(async () => expect((await core.snapshot()).rows.jobs.filter(({ runId, state }) => runId === run && state === 'accepted')).toHaveLength(1))
  hold('No connection to Higgsfield.')
  await vi.waitFor(async () => expect(await wait(agent, run, 0)).toMatchObject({
    awaited: 1, heldUp: 'No connection to Higgsfield. Nothing is lost: HiggsFlow keeps trying.', notArrived: [{ state: 'failed', reason: 'Signed out of Higgsfield.' }],
  }))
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

it('waits for 45 seconds at most, and refuses a Run that is not there', async () => {
  const { agent } = await start('Refusals')
  expect(await agent.refused('wait_for_run', { id: 'gone' })).toBe('There is no such Run.')
  expect(await agent.refused('wait_for_run', { id: 'gone', seconds: 46 })).toBe('Wait for 45 seconds at most, and then ask again.')
  expect(await agent.refused('wait_for_run', { id: 'gone', seconds: -1 })).toBe('Give the seconds to wait, or 0 for none.')
})
