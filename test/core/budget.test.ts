import { beforeEach, expect, it } from 'vitest'
import { left, waits } from './asking'
import { accepted, AGENT, newProject, refused, sharedCore, testGenerator, USER } from './helper'
import { entryOf, next, planned, redo, undo, undoPart } from './undoing'

const CODEX = { ...AGENT, name: 'Codex' }
const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator })
const costs = (credits: number) => { fake.answers.price = async () => ({ credits }) }
beforeEach(() => costs(2))

/** A Project with one Node for each name, and what an Agent does there. */
async function film(...names: string[]) {
  const core = shared()
  const project = await newProject(core)
  const nodes: string[] = []
  for (const name of names) nodes.push(await project.add('image', name, 'in the rain'))
  const generate = (id: string, credits = 2, agent = AGENT) => core.run(agent, 'generate', { id, credits })
  return {
    ...project, core, nodes, generate,
    budget: (credits: number | null) => project.act('set_budget', { id: project.id, credits }),
    left: () => left(core, project.id),
    runs: async () => (await core.snapshot()).rows.runs.filter(({ projectId }) => projectId === project.id),
    /** What Agents wait for in it. */
    asked: () => core.approvals().filter((approval) => approval.project.id === project.id),
  }
}

it('lets Agents generate without asking until a Run does not fit, which then needs Approval for all of it and lowers nothing', async () => {
  const { core, act, nodes: [anna, max, tram], ...project } = await film('Anna', 'Max', 'Tram')
  await act('change_variants', { id: max!, variants: 3 })
  expect(await project.left()).toBeNull()
  await project.budget(7)
  expect(await project.left()).toBe(7)

  expect(await project.generate(anna!)).toMatchObject({ ok: true })
  expect(await project.left()).toBe(5)
  expect((await core.activityOf(project.id, 1))[0]).toMatchObject({ actor: AGENT, actions: ['generate'] })

  // Three Results take 6. The 5 that are left do not count towards them.
  const approval = waits(await project.generate(max!, 6))
  expect(approval).toMatchObject({ credits: 6, results: 3, state: 'waiting' })
  expect(await project.left()).toBe(5)
  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  expect(core.approval(AGENT, approval.id)).toMatchObject({ end: { state: 'done' } })
  expect(await project.left()).toBe(5)

  // All Agents share it.
  expect(await project.generate(tram!, 2, CODEX)).toMatchObject({ ok: true })
  expect(await project.left()).toBe(3)
  expect(await project.runs()).toHaveLength(3)
})

it('gives the last Credits to only one of several Runs that are asked for at the same moment, whoever asks', async () => {
  const { core, nodes, ...project } = await film('Anna', 'Max', 'Tram', 'Rain')
  costs(3)
  await project.budget(7)
  const outcomes = await Promise.all(nodes.map((id, index) => project.generate(id, 3, [AGENT, CODEX][index % 2])))
  expect(outcomes.filter(({ ok }) => ok)).toHaveLength(2)
  expect(outcomes.filter(({ ok }) => !ok).map(waits)).toMatchObject([{ credits: 3 }, { credits: 3 }])
  expect(await project.runs()).toHaveLength(2)
  expect(await project.left()).toBe(1)
  for (const { id } of project.asked()) core.decline(USER, id, null)
})

it('takes Runs that are asked for together as a whole or not at all, and counts fractions exactly', async () => {
  const { core, nodes: [anna, max, tram], ...project } = await film('Anna', 'Max', 'Tram')
  costs(0.1)
  const both = () => core.runTogether(AGENT, [anna, max].map((id) => ({ action: 'generate', input: { id, credits: 0.1 } })))
  await project.budget(0.19)
  expect(waits(await both())).toMatchObject({ credits: 0.2, results: 2 })
  expect([await project.runs(), await project.left()]).toEqual([[], 0.19])
  await project.budget(0.3)
  expect(await both()).toMatchObject({ ok: true })
  expect(await project.left()).toBe(0.1)
  expect(await project.generate(tram!, 0.1)).toMatchObject({ ok: true })
  expect(await project.left()).toBe(0)
})

it('asks for every Run once the Budget is used up, also for one that is free', async () => {
  const { nodes: [anna, max, tram], ...project } = await film('Anna', 'Max', 'Tram')
  await project.budget(2)
  costs(0)
  expect(await project.generate(max!)).toMatchObject({ ok: true })
  costs(2)
  expect(await project.generate(anna!)).toMatchObject({ ok: true })
  expect(await project.left()).toBe(0)
  costs(0)
  expect(waits(await project.generate(tram!))).toMatchObject({ credits: 0 })
})

it('still refuses an Agent a Run that takes more than it said, and leaves the user their own button', async () => {
  const { core, generate, nodes: [anna], ...project } = await film('Anna')
  await project.budget(10)
  costs(3)
  expect(await generate(anna!, 2)).toMatchObject({ ok: false, reason: '"Anna" takes 3 credits now, not 2. Nothing was sent.' })
  await accepted(core, 'generate', { id: anna, credits: 3 })
  expect(await project.runs()).toHaveLength(1)
  expect(await project.left()).toBe(10)
})

it('begins anew when the user changes the Budget, and asks for everything again when they end it', async () => {
  const { nodes: [anna, max, tram], ...project } = await film('Anna', 'Max', 'Tram')
  await project.budget(3)
  await project.generate(anna!)
  expect(await project.left()).toBe(1)
  // What was taken before does not count towards it.
  await project.budget(2)
  expect(await project.left()).toBe(2)
  expect(await project.generate(max!)).toMatchObject({ ok: true })
  await project.budget(100)
  await project.budget(null)
  expect(await project.left()).toBeNull()
  expect(waits(await project.generate(tram!))).toMatchObject({ credits: 2 })
})

it('lets only the user set the Budget, records it, and never undoes it', async () => {
  const { core, id, act, nodes: [anna], ...project } = await film('Anna')
  const onlyUser = { ok: false, reason: 'Only the user can do this. Ask them to do it in HiggsFlow.' }
  for (const credits of [50, null]) expect(await core.run(AGENT, 'set_budget', { id, credits })).toEqual(onlyUser)
  expect(await core.runTogether(AGENT, [{ action: 'set_budget', input: { id, credits: 50 } }, { action: 'generate', input: { id: anna, credits: 2 } }]))
    .toMatchObject(onlyUser)
  expect(await project.left()).toBeNull()

  await act('rename_node', { id: anna!, name: 'Hanna' })
  await undo(core, id)
  for (const credits of [50, 80, null, 20]) await project.budget(credits)
  expect((await core.activityOf(id, 4)).map(({ actor, actions, summary }) => [actor.kind, actions, summary])).toEqual([
    ['user', ['set_budget'], 'set the budget to 20 credits'], ['user', ['set_budget'], 'end the budget'],
    ['user', ['set_budget'], 'change the budget to 80 credits'], ['user', ['set_budget'], 'set the budget to 50 credits'],
  ])
  const [set] = await core.activityOf(id, 1)
  expect(await core.undoStep(USER, set!.id)).toEqual({ ok: false, reason: `Step ${set!.id} cannot be undone.` })
  // What was undone before can still be redone, and undo passes over the Budget.
  expect(await next(core, id)).toEqual(['change the text of Anna', 'rename Anna'])
  await redo(core, id)
  expect(await next(core, id)).toEqual(['rename Anna', null])
  await undo(core, id, AGENT)
  expect(await project.left()).toBe(20)
})

it('gives no Credits back when somebody undoes what an Agent did', async () => {
  const { core, id, act, nodes: [anna], ...project } = await film('Anna')
  await act('rename_project', { id, name: 'Rain' })
  await project.budget(10)
  const outcome = await core.runTogether(AGENT, [{ action: 'rename_project', input: { id, name: 'Fog' } }, { action: 'generate', input: { id: anna, credits: 2 } }])
  expect(outcome).toMatchObject({ ok: true })
  expect(await project.left()).toBe(8)
  for (let step = 0; step < 2; step++) await undo(core, id, AGENT)
  expect((await core.snapshot()).rows.projects.find((each) => each.id === id)).toMatchObject({ name: 'Film', budget: { credits: 10 } })
  expect(await project.left()).toBe(8)
  await redo(core, id)
  expect(await project.left()).toBe(8)
})

it('leaves the Budget and what was taken from it alone when the user undoes a part', async () => {
  const { core, id, nodes: [anna], ...project } = await film('Anna')
  const renamed = await entryOf(core, 'rename_project', { id, name: 'Fog' })
  await project.budget(10)
  await project.generate(anna!)
  await project.budget(8)
  expect(await project.generate(anna!)).toMatchObject({ ok: false })
  const [set] = await core.activityOf(id, 1)
  expect(await planned(core, { entries: [set!.id] })).toEqual({ undone: [], stays: { 'change the budget to 8 credits': ['It cannot be undone.'] } })

  const spent = 'Its Credits are spent, and what was generated stays.'
  expect(await planned(core, { from: renamed })).toEqual({ undone: ['rename Film'], stays: { 'generate Anna': [spent] } })
  await undoPart(core, { from: renamed })
  expect((await core.snapshot()).rows.projects.find((each) => each.id === id)).toMatchObject({ name: 'Film', budget: { credits: 8 } })
  // Also in what undoing the part wrote.
  await undo(core, id)
  await redo(core, id)
  expect(await project.left()).toBe(8)
})

it.each([
  [0, 'A budget needs more than 0 credits. To have none, end it.'], [-5, 'A budget needs more than 0 credits. To have none, end it.'],
  [1_000_001, 'A budget can have at most 1,000,000 credits.'], ['many', 'Give the budget as a number of credits.'], [undefined, 'Give the budget as a number of credits.'],
])('refuses a Budget of %s', async (credits, reason) => {
  const { core, id } = await film()
  expect(await refused(core, 'set_budget', { id, credits })).toBe(reason)
})

it('lets no old question start a Run a second time that the Budget allowed meanwhile', async () => {
  const { core, nodes: [anna, max], ...project } = await film('Anna', 'Max')
  const before = waits(await project.generate(anna!))
  const others = [waits(await project.generate(anna!, 2, CODEX)), waits(await project.generate(max!))]
  await project.budget(10)
  // The user was asked, so they answer. Only when the Agent asks once more does it look at the Budget.
  expect(project.asked()).toEqual([before, ...others])
  const done = await project.generate(anna!)
  expect(done).toMatchObject({ ok: true })
  expect(project.asked()).toEqual(others)
  expect(core.approval(AGENT, before.id)).toMatchObject({ end: { state: 'done', results: [(done as { result: unknown }).result], withinBudget: true } })
  expect(await core.approve(USER, before.id)).toMatchObject({ ok: false })
  // An answer is still an answer, and what the user approves does not lower the Budget.
  expect(await core.approve(USER, others[1]!.id)).toEqual({ ok: true })
  expect(core.approval(AGENT, others[1]!.id)!.end).not.toHaveProperty('withinBudget')
  expect(await project.left()).toBe(8)
  expect(await project.runs()).toHaveLength(2)
})
