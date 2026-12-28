import { expect, it } from 'vitest'
import { ask, askedAnew, filmWithAnna, left, runs, stands } from './asking'
import { AGENT, USER } from './helper'

/** Anna with three variants, and Max. An Agent asks for both together, or gets to know why nobody is asked. */
async function filmWithTwo() {
  const { fake, core, film, anna } = await filmWithAnna()
  const max = await film.add('image', 'Max', 'beard')
  await film.act('change_variants', { id: anna, variants: 3 })
  const both: [string, unknown][] = [['generate', { id: anna, credits: 6 }], ['generate', { id: max, credits: 2 }]]
  async function whyNot(): Promise<string> {
    const outcome = await core.runTogether(AGENT, both.map(([action, input]) => ({ action, input })))
    return outcome.ok || outcome.approval ? 'The user was asked' : outcome.reason
  }
  return { fake, core, film, anna, max, both, whyNot }
}

it('names what Higgsfield asks for these Runs now, and not what it asked before', async () => {
  const { fake, core, anna, max, both } = await filmWithTwo()
  // Both are remembered now, as for the buttons and for Agents that read a price.
  expect([await core.price(anna), await core.price(max)]).toEqual([{ credits: 6 }, { credits: 2 }])
  fake.answers.price = async ({ name }) => ({ credits: name === 'Anna' ? 0.15 : 0 })
  const approval = await ask(core, both)
  expect(approval).toMatchObject({ credits: 0.45, runs: [{ name: 'Anna', count: 3, credits: 0.45 }, { name: 'Max', count: 1, credits: 0 }] })
  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  expect(await runs(core)).toMatchObject([{ name: 'Anna', credits: 0.15 }, { name: 'Max', credits: 0 }])
})

it('asks nobody about Runs that do not fit together into what is left, or whose price is not known', async () => {
  const { fake, core, both, whyNot } = await filmWithTwo()
  fake.answers.left = async () => 7.5
  expect(await whyNot()).toBe('"Max" takes 2 credits, but the user has fewer left for it. Nothing was sent.')
  fake.answers.left = async () => 1
  expect(await whyNot()).toBe('"Anna" takes 6 credits, but the user has fewer left for it. Nothing was sent.')
  fake.answers.left = async () => 8
  fake.answers.price = async ({ name }) => (name === 'Max' ? { unknown: 'No connection to Higgsfield.', problem: 'no-connection' } : { credits: 2 })
  expect(await whyNot()).toBe('It is not known how many credits "Max" takes, so nothing was sent. No connection to Higgsfield.')
  expect(core.approvals()).toEqual([])

  fake.answers.price = async () => ({ credits: 2 })
  expect(await ask(core, both)).toMatchObject({ credits: 8 })
  // Then Higgsfield decides.
  fake.answers.left = async () => null
  expect(await ask(core, both)).toMatchObject({ credits: 8 })
  expect([await runs(core), fake.sent]).toEqual([[], []])
})

it('asks for as many variants as the Agent wants, and asks anew when it wants others', async () => {
  const { fake, core, film, anna } = await filmWithTwo()
  const approval = await ask(core, [['generate', { id: anna, credits: 6, count: 2 }]])
  expect(approval).toMatchObject({ results: 2, credits: 4, runs: [{ count: 2, credits: 4 }] })
  const other = await ask(core, [['generate', { id: anna, credits: 6, count: 1 }]])
  expect(core.approvals()).toEqual([other])
  expect(await core.approve(USER, other.id)).toEqual({ ok: true })
  await expect.poll(() => fake.sent).toHaveLength(1)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  // Of a Budget it takes no more than that either.
  await film.act('set_budget', { id: film.id, credits: 5 })
  expect(await core.run(AGENT, 'generate', { id: anna, credits: 6, count: 2 })).toMatchObject({ ok: true })
  expect(await left(core, film.id)).toBe(1)
})

it('takes the higher price only after the user approved that one, too', async () => {
  const { fake, core, both } = await filmWithTwo()
  const first = await ask(core, both)
  fake.answers.price = async () => ({ credits: 2.5 })
  const dearer = await askedAnew(core, first)
  expect(dearer).toMatchObject({ credits: 10, again: 'It takes 10 credits now, not 8.' })
  expect(fake.sent).toEqual([])
  // The Agent had said 6 and 2. What the user approved counts.
  expect(await core.approve(USER, dearer.id)).toEqual({ ok: true })
  expect(await runs(core)).toMatchObject([{ name: 'Anna', count: 3, credits: 2.5 }, { name: 'Max', count: 1, credits: 2.5 }])
  expect(stands(core, first)).toMatchObject({ approval: { id: dearer.id }, end: { state: 'done' } })
})

it('sends nothing the user approved when too few Credits are left by then, and tells both', async () => {
  const { fake, core, both } = await filmWithTwo()
  const reason = '"Max" takes 2 credits, but you have only 1 credit left for it. Nothing was sent.'
  const approval = await ask(core, both)
  fake.answers.left = async () => 7
  expect(await core.approve(USER, approval.id)).toMatchObject({ ok: false, reason })
  // What is on the account is for the user alone.
  expect(stands(core, approval)).toMatchObject({ end: { state: 'refused', reason: '"Max" takes 2 credits, but the user has fewer left for it. Nothing was sent.' } })
  // Nor is the user asked anew about a higher price they could not pay.
  fake.answers.left = async () => 8
  const next = await ask(core, both)
  fake.answers.price = async () => ({ credits: 3 })
  expect(await core.approve(USER, next.id)).toMatchObject({
    ok: false, reason: '"Anna" takes 9 credits, but you have only 8 credits left for it. Nothing was sent.',
  })
  expect(core.approvals()).toEqual([])
  expect([await runs(core), fake.sent]).toEqual([[], []])
})
