import { expect, it } from 'vitest'
import type { Approval } from '../../src/shared/approvals'
import type { Price } from '../../src/shared/credits'
import { ask, askedAnew, filmWithAnna, runs, stands } from './asking'
import { AGENT, USER } from './helper'

it('asks anew when it takes more Credits or would be made from something else, and does nothing until that is approved', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const nothingDone = async () => expect([await runs(core), fake.sent]).toEqual([[], []])
  const first = await ask(core, [['generate', { id: anna, credits: 2 }]])
  fake.answers.price = async () => ({ credits: 3 })
  const dearer = await askedAnew(core, first)
  expect(dearer).toMatchObject({ credits: 3, runs: [{ nodeId: anna, credits: 3 }], again: 'It takes 3 credits now, not 2.', state: 'waiting' })
  expect(core.approvals()).toEqual([dearer])
  await nothingDone()

  await film.act('write_text', { id: anna, text: 'blue coat' })
  const changed = await askedAnew(core, dearer)
  expect(changed.again).toBe('What would be generated has changed since you were asked.')
  await film.act('change_variants', { id: anna, variants: 2 })
  const more = await askedAnew(core, changed)
  expect(more).toMatchObject({
    results: 2, credits: 6, again: 'What would be generated has changed since you were asked. It takes 6 credits now, not 3.',
  })
  await nothingDone()
  // Whoever approved the old numbers has not approved the new ones.
  expect(await core.approve(USER, first.id)).toMatchObject({ ok: false, reason: 'No Agent waits for this any more.' })
  // The Agent that waits for the first one is told of the last.
  expect(stands(core, first)).toEqual({ approval: more, end: null })

  // What makes no difference to the Results is no reason to ask, nor is a lower price.
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await film.act('move_nodes', { nodes: [{ id: anna, x: 7, y: 7 }] })
  fake.answers.price = async () => ({ credits: 1 })
  expect(await core.approve(USER, more.id)).toEqual({ ok: true })
  expect(await runs(core)).toMatchObject([{ prompt: 'blue coat', count: 2, credits: 1 }])
  expect(stands(core, first)).toMatchObject({ approval: { id: more.id }, end: { state: 'done' } })
})

it('says so when what was approved cannot be done any more, and asks nobody anew', async () => {
  const { core, film, anna } = await filmWithAnna()
  const max = await film.add('image', 'Max', 'beard')
  const [forAnna, forMax] = [await ask(core, [['generate', { id: anna, credits: 2 }]]), await ask(core, [['generate', { id: max, credits: 2 }]])]
  // The button of the user works as always, whoever waits.
  await film.generate(anna, 2)
  await film.act('delete_nodes', { ids: [max] })
  for (const [approval, reason] of [[forAnna, '"Anna" is already generating.'], [forMax, 'This Node no longer exists.']] as const) {
    expect(await core.approve(USER, approval.id)).toEqual({ ok: false, reason })
    expect(stands(core, approval)).toMatchObject({ end: { state: 'refused', reason } })
  }
  expect(core.approvals()).toEqual([])
  expect(await runs(core)).toHaveLength(1)
})

it('has one waiting Approval of an Agent for a Node: the one that waits for the same, or the newest', async () => {
  const { core, film, anna } = await filmWithAnna()
  const max = await film.add('image', 'Max', 'beard')
  const both: [string, unknown][] = [['write_text', { id: max, text: 'long beard' }], ['generate', { id: anna, credits: 2 }], ['generate', { id: max, credits: 2 }]]
  const first = await ask(core, both)
  expect(await ask(core, both)).toEqual(first)
  expect((await Promise.all([ask(core, both), ask(core, both)])).map(({ id }) => id)).toEqual([first.id, first.id])
  const codex = { ...AGENT, name: 'Codex' }
  const other = await ask(core, both, codex)
  expect(other.id).not.toBe(first.id)

  // Asked for something else on one of the Nodes, or for the same when it became something else, the newest counts.
  const alone = await ask(core, [['generate', { id: anna, credits: 2 }]])
  expect(core.approvals()).toEqual([other, alone])
  expect(stands(core, first)).toEqual({ approval: alone, end: null })
  await film.act('write_text', { id: anna, text: 'blue coat' })
  const newer = await ask(core, [['generate', { id: anna, credits: 2 }]])
  expect(newer).toMatchObject({ again: null })
  const second = await ask(core, [['generate', { id: max, credits: 2 }]])
  expect(core.approvals()).toEqual([other, newer, second])
})

it('has the same wait again when Higgsfield has a problem, unless the Agent asked for something else on the Node meanwhile or was stopped', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const first = await ask(core, [['generate', { id: anna, credits: 2 }]])
  /** Approves, and while the price is asked for does this. */
  async function approveWhile(id: string, meanwhile: () => Promise<unknown>) {
    const price = Promise.withResolvers<Price>()
    const asked = fake.asked.length
    fake.answers.price = () => price.promise
    const answer = core.approve(USER, id)
    await expect.poll(() => fake.asked.length).toBe(asked + 1)
    fake.answers.price = async () => ({ credits: 2 })
    await meanwhile()
    price.resolve({ unknown: 'Signed out of Higgsfield.', problem: 'signed-out' })
    return answer
  }
  const again = 'It was approved, but nothing was done: Signed out of Higgsfield.'
  expect(await approveWhile(first.id, async () => expect(core.approvals()).toMatchObject([{ state: 'approved' }])))
    .toMatchObject({ ok: false, problem: 'signed-out', approval: { ...first, again } })
  expect(core.approvals()).toEqual([{ ...first, again }])
  // The same is still the same.
  expect(await ask(core, [['generate', { id: anna, credits: 2 }]])).toMatchObject({ id: first.id })

  let other: Approval
  const answer = await approveWhile(first.id, async () => {
    await film.act('write_text', { id: anna, text: 'blue coat' })
    other = await ask(core, [['generate', { id: anna, credits: 2 }]])
  })
  expect(answer).toMatchObject({ ok: false, problem: 'signed-out', approval: { id: other!.id } })
  expect(core.approvals()).toEqual([other!])
  expect(stands(core, first)).toEqual({ approval: other!, end: null })

  expect(await approveWhile(other!.id, () => core.stopAgent(AGENT.name))).toMatchObject({ ok: false, reason: 'Claude Code was stopped before it was done, so nothing was changed.' })
  expect(core.approvals()).toEqual([])
  expect(stands(core, first)).toMatchObject({ end: { state: 'declined' } })
  expect([await runs(core), fake.sent]).toEqual([[], []])
})
