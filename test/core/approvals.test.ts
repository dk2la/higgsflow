import { expect, it } from 'vitest'
import { ask, filmWithAnna, runs, stands } from './asking'
import { AGENT, ENOUGH, newProject, openTestCore, testGenerator, USER } from './helper'

it('asks the user when an Agent wants to generate, and starts the Run as that Agent once they approve', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  await film.act('change_variants', { id: anna, variants: 3 })
  const before = [await core.snapshot(), await core.activity()]

  const approval = await ask(core, [['generate', { id: anna, credits: 6 }], ['generate', { id: max, credits: 2 }]])
  expect(approval).toMatchObject({
    agent: 'Claude Code', about: 'credits', project: { id: film.id, name: 'Film' }, results: 4, credits: 8, state: 'waiting',
    runs: [{ nodeId: anna, name: 'Anna', count: 3, credits: 6 }, { nodeId: max, name: 'Max', count: 1, credits: 2 }],
  })
  expect(core.approvals()).toEqual([approval])
  expect([await core.snapshot(), await core.activity()]).toEqual(before)
  expect(fake.sent).toEqual([])

  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  expect(await runs(core)).toMatchObject([{ nodeId: anna, state: 'running', count: 3 }, { nodeId: max, state: 'running', count: 1 }])
  expect((await core.activity(1))[0]).toMatchObject({ actor: AGENT, actions: ['generate', 'generate'] })
  expect(core.approvals()).toEqual([])
  await fake.finish('Max')
  await expect.poll(() => film.results()).toEqual(['Max: new'])

  // Answered once, it cannot be answered again.
  expect(await core.approve(USER, approval.id)).toEqual({ ok: false, reason: 'No Agent waits for this any more.' })
  expect(await runs(core)).toHaveLength(2)
})

it('tells the Agent that asked what the user decided, and why', async () => {
  const { core, anna } = await filmWithAnna()
  const before = await core.snapshot()
  const generate: [string, unknown] = ['generate', { id: anna, credits: ENOUGH }]
  const heard: string[][] = []
  core.onApprovals((open) => heard.push(open.map(({ state }) => state)))

  const first = await ask(core, [generate])
  expect(stands(core, first)).toEqual({ approval: first, end: null })
  expect(core.decline(USER, first.id, '  Make her coat blue first.  ')).toEqual({ ok: true })
  expect(stands(core, first)).toMatchObject({ approval: { id: first.id }, end: { state: 'declined', why: 'Make her coat blue first.' } })
  expect(core.decline(USER, first.id, '')).toEqual({ ok: false, reason: 'No Agent waits for this any more.' })
  expect(await core.snapshot()).toEqual(before)

  // Declined is no answer for ever.
  const second = await ask(core, [generate, ['rename_node', { id: anna, name: 'Hanna' }]])
  expect(second).toMatchObject({ others: 1 })
  expect(core.decline(USER, second.id, ' ')).toEqual({ ok: true })
  expect(stands(core, second)).toMatchObject({ end: { state: 'declined', why: null } })

  const third = await ask(core, [generate, ['rename_node', { id: anna, name: 'Hanna' }]])
  await core.approve(USER, third.id)
  const [run] = await runs(core)
  expect(core.approval(AGENT, third.id)).toMatchObject({ end: { state: 'done', results: [{ id: run!.id }, undefined], step: { summary: 'rename Anna and 1 more change' } } })
  expect(heard).toEqual([['waiting'], [], ['waiting'], [], ['waiting'], ['approved'], []])
})

it('lets no Agent answer, and tells it nothing about what others asked', async () => {
  const { fake, core, anna } = await filmWithAnna()
  const approval = await ask(core, [['generate', { id: anna, credits: ENOUGH }]])
  const onlyUser = { ok: false, reason: 'Only the user can do this. Ask them to do it in HiggsFlow.' }
  expect(await core.approve(AGENT, approval.id)).toEqual(onlyUser)
  expect(core.decline(AGENT, approval.id, null)).toEqual(onlyUser)
  expect(core.approvals()).toEqual([approval])
  expect(fake.sent).toEqual([])
  expect(stands(core, approval, { kind: 'agent', name: 'Codex' })).toBeNull()
  expect(core.approval(AGENT, 'unknown')).toBeNull()
})

it('refuses an Agent at once what the user could not do either, and does not ask about it', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const [anna, max] = [await film.add('image', 'Anna'), await other.add('image', 'Max', 'beard')]
  const why = async (...asked: [string, unknown][]) => {
    const outcome = await core.runTogether(AGENT, asked.map(([action, input]) => ({ action, input })))
    return outcome.ok || outcome.approval ? 'asked' : outcome.reason
  }
  expect(await why(['generate', { id: anna, credits: 2 }])).toBe('Write a prompt or link a text.')
  await film.act('write_text', { id: anna, text: 'red coat' })
  expect(await why(['generate', { id: anna, credits: 1 }])).toBe('"Anna" takes 2 credits now, not 1. Nothing was sent.')
  expect(await why(['generate', { id: anna, credits: 2 }], ['generate', { id: max, credits: 2 }]))
    .toBe('Actions sent as one must all change the same Project, or all change Model groups.')
  expect(await why(['generate', { id: anna, credits: 2 }], ['rename_node', { id: 'gone', name: 'x' }])).toBe('This Node no longer exists.')
  expect(await why(['delete_project', { id: 'gone' }])).toBe('This Project no longer exists.')
  fake.answers.price = async () => ({ unknown: 'You are signed out of Higgsfield.' })
  expect(await why(['generate', { id: anna, credits: 2 }])).toBe('It is not known how many credits "Anna" takes, so nothing was sent. You are signed out of Higgsfield.')
  expect(core.approvals()).toEqual([])
  expect(fake.sent).toEqual([])
})
