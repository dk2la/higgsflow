import { rename } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { newProject, testGenerator, USER } from '../core/helper'
import { enter, FORMS, openTestServer, sharedCore, startIn } from './helper'

const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator, moveToTrash: (path) => rename(path, `${path} in the Trash`) })

interface Asked { done: false; approval: { id: string } & Record<string, unknown>; next: string }
interface Stands { id: string; state: string; [more: string]: unknown }

it('tells an Agent at once that the user was asked, and then what they decided', async () => {
  const { core, film, agent } = await startIn(shared(), 'Asked')
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  await film.act('change_variants', { id: anna, variants: 2 })
  const actions = [
    { action: 'rename_node', input: { id: max, name: 'Old Max' } },
    { action: 'generate', input: { id: anna, credits: 4 } }, { action: 'generate', input: { id: max, credits: 2 } },
  ]
  const { approval: { id, ...approval }, ...asked } = await agent.read<Asked>('do_together', { actions })
  expect(approval).toEqual({
    project: { id: film.id, name: 'Asked' }, runs: [{ node: { id: anna, name: 'Anna' }, results: 2, credits: 4 }, { node: { id: max, name: 'Old Max' }, results: 1, credits: 2 }],
    results: 3, credits: 6,
  })
  expect(asked).toEqual({ done: false, next: 'The user was asked for their Approval. Nothing is done before they answer. Call wait_for_approval with its id to learn what they decided.' })
  expect(await agent.read<Stands>('wait_for_approval', { id, seconds: 0 })).toEqual({
    id, state: 'waiting', more: 'The user has not answered yet, and nothing was done. Ask again to go on waiting.',
  })
  expect(fake.sent).toEqual([])

  const waiting = agent.read<Stands>('wait_for_approval', { id })
  expect(core.decline(USER, id, 'Only Anna, please.')).toEqual({ ok: true })
  expect(await waiting).toEqual({ id, state: 'declined', why: 'Only Anna, please.', next: 'Nothing was done. Do not ask for the same again unless the user wants it.' })

  const again = await agent.read<Asked>('generate', { id: anna, credits: 4 })
  const done = agent.read<Stands>('wait_for_approval', { id: again.approval.id })
  await core.approve(USER, again.approval.id)
  const [run] = (await core.snapshot()).rows.runs.filter((each) => each.projectId === film.id)
  expect(await done).toEqual({ id: again.approval.id, state: 'done', results: [{ id: run!.id }] })
  expect((await core.activity(1))[0]).toMatchObject({ actor: { kind: 'agent', name: 'Codex' }, actions: ['generate'] })
})

it('tells it when the user is asked anew, and when what they approved could not be done', async () => {
  const { core, film, agent } = await startIn(shared(), 'Anew')
  const anna = await film.add('image', 'Anna', 'red coat')
  const { approval } = await agent.read<Asked>('generate', { id: anna, credits: 2 })
  await film.act('write_text', { id: anna, text: 'blue coat' })
  const waiting = agent.read<Stands>('wait_for_approval', { id: approval.id })
  await core.approve(USER, approval.id)
  const [next] = core.approvals()
  const asked = { id: next!.id, state: 'waiting', askedAnew: 'What would be generated has changed since you were asked.' }
  expect(await waiting).toMatchObject(asked)
  // With the old id it waits for the new one.
  expect(await agent.read<Stands>('wait_for_approval', { id: approval.id, seconds: 0 })).toMatchObject(asked)
  await film.act('delete_nodes', { ids: [anna] })
  await core.approve(USER, next!.id)
  expect(await agent.read<Stands>('wait_for_approval', { id: approval.id })).toEqual({
    id: next!.id, state: 'refused', reason: 'This Node no longer exists.', next: 'The user approved it, but it could not be done. Nothing was changed.',
  })
})

it('lets an Agent delete a Project only after the user approved', async () => {
  const { core, film, agent } = await startIn(shared(), 'Deleted')
  const { approval } = await agent.read<Asked>('delete_project', { id: film.id })
  expect(approval).toMatchObject({ project: { id: film.id, name: 'Deleted' }, deletes: 'the Project' })
  expect((await core.snapshot()).rows.projects.map(({ id }) => id)).toContain(film.id)
  await core.approve(USER, approval.id)
  expect(await agent.read<Stands>('wait_for_approval', { id: approval.id })).toMatchObject({ state: 'done' })
  expect((await core.snapshot()).rows.projects.map(({ id }) => id)).not.toContain(film.id)
})

it.each(Object.keys(FORMS) as (keyof typeof FORMS)[])('has no way for an Agent to answer, or to look into what others asked, in form %s', async (form) => {
  const core = shared()
  const film = await newProject(core, 'Two')
  const server = await openTestServer(core)
  const [claude, codex] = [await enter(server, (await server.connect('Claude')).secret, form), await enter(server, (await server.connect('Codex')).secret, form)]
  const { approval } = await claude.read<Asked>('generate', { id: await film.add('image', 'Anna', 'a'), credits: 2 })
  const { tools } = await claude.client.listTools()
  expect(tools.map(({ name }) => name).filter((name) => /approv|declin|answer/.test(name))).toEqual(['wait_for_approval'])
  expect(await claude.refused('do_together', { actions: [{ action: 'approve', input: { id: approval.id } }] })).toContain('There is no Action called "approve".')
  const unknown = 'HiggsFlow knows no such Approval of yours. What was not answered when it was closed is gone, and nothing of it was done. Look at the Board, and ask again if it is still wanted.'
  for (const id of [approval.id, 'made up']) expect(await codex.refused('wait_for_approval', { id })).toBe(unknown)
  expect(core.approvals().map(({ id }) => id)).toContain(approval.id)
  core.decline(USER, approval.id, null)
  expect(await claude.read<Stands>('wait_for_approval', { id: approval.id })).toEqual({
    id: approval.id, state: 'declined', next: 'Nothing was done. Do not ask for the same again unless the user wants it.',
  })
})
