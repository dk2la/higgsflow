import { expect, it, vi } from 'vitest'
import { ask, filmWithAnna, runs, stands } from './asking'
import { accepted, AGENT, USER } from './helper'

const OTHER: typeof AGENT = { kind: 'agent', name: 'Claude Code 2' }

const STOPPED = 'The user stopped you in HiggsFlow, so nothing you ask for is done. Do not try again or look for another way: tell them so, and wait until they say that you may go on.'

it('refuses all that a stopped Agent asks for, and nobody else, until the user lets it continue', async () => {
  const { core, film, anna } = await filmWithAnna()
  const rename = { id: anna, name: 'Hanna' }
  const first = await core.run(AGENT, 'rename_node', rename)
  if (!first.ok) throw new Error(first.reason)
  await core.stopAgent(AGENT.name)
  await core.stopAgent(AGENT.name) // pressed twice

  expect(await core.run(AGENT, 'rename_node', { id: anna, name: 'Anne' })).toEqual(refused)
  expect(await core.runTogether(AGENT, [{ action: 'rename_node', input: rename }, { action: 'delete_nodes', input: { ids: [anna] } }])).toEqual(refused)
  expect(await core.undoStep(AGENT, first.entry!)).toEqual(refused)
  expect(await core.undo(AGENT, film.id)).toEqual(refused)
  expect((await film.node(anna)).name).toBe('Hanna')

  await accepted(core, 'write_text', { id: anna, text: 'blue coat' }, OTHER)
  await accepted(core, 'rename_node', { id: anna, name: 'Anna' }, USER)
  core.letAgentContinue(AGENT.name)
  await accepted(core, 'rename_node', { id: anna, name: 'Anne' }, AGENT)
  expect(await film.node(anna)).toMatchObject({ name: 'Anne', text: 'blue coat' })
})

it('declines what the Agent waits for, and leaves alone what other Agents wait for and the Runs that began', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const [max, tram] = [await film.add('image', 'Max', 'beard'), await film.add('image', 'Tram', 'yellow')]
  const generate = (id: string, agent: typeof AGENT = AGENT) => ask(core, [['generate', { id, credits: 2 }]], agent)
  expect(await core.approve(USER, (await generate(anna)).id)).toEqual({ ok: true })
  const mine = [await generate(max), await generate(tram)]
  const others = await generate(max, OTHER)
  await core.stopAgent(AGENT.name)

  expect(core.approvals()).toEqual([others])
  for (const each of mine) {
    expect(stands(core, each)).toMatchObject({ end: { state: 'declined', why: 'The user stopped you before it was done.' } })
    expect(await core.approve(USER, each.id)).toEqual({ ok: false, reason: 'No Agent waits for this any more.' })
  }
  expect(await core.approve(USER, others.id)).toEqual({ ok: true })
  await fake.finish('Max')
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(expect.arrayContaining(['Anna: new', 'Max: new']))
  expect((await runs(core)).map(({ state }) => state)).toEqual(['done', 'done'])
  expect(fake.sent.map(({ name }) => name).sort()).toEqual(['Anna', 'Max'])
})

/** Something that goes on until the test says so. */
function held<Result>(result: Result) {
  const began = Promise.withResolvers<void>()
  const end = Promise.withResolvers<Result>()
  return { began: began.promise, letGo: () => end.resolve(result), wait: () => { began.resolve(); return end.promise } }
}
const refused = { ok: false, reason: STOPPED }

it('gives up at once what waits for a price, also when the user has approved it, and never asks for it later', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const price = held({ credits: 2 })
  const approval = await ask(core, [['generate', { id: anna, credits: 2 }]])
  const max = await film.add('image', 'Max', 'beard')
  fake.answers.price = price.wait
  const before = await core.snapshot()
  const [asking, approving] = [core.run(AGENT, 'generate', { id: max, credits: 2 }), core.approve(USER, approval.id)]
  await vi.waitFor(() => expect(fake.asked).toHaveLength(3))
  await core.stopAgent(AGENT.name)

  expect(await asking).toEqual(refused)
  expect(await approving).toEqual({ ok: false, reason: 'Claude Code was stopped before it was done, so nothing was changed.' })
  expect(stands(core, approval)).toMatchObject({ end: { state: 'declined', why: 'The user stopped you before it was done.' } })
  // Letting it continue does not bring back what was given up.
  core.letAgentContinue(AGENT.name)
  price.letGo()
  await film.act('rename_node', { id: max, name: 'Max' })
  expect(core.approvals()).toEqual([])
  expect(await core.snapshot()).toEqual(before)
  expect(fake.sent).toEqual([])
})
