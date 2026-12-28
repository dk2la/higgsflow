import { expect, it } from 'vitest'
import { accepted, AGENT, ENOUGH, newDataFolder, newProject, openTestCore, testGenerator, USER } from './helper'

it('does several Actions as one change with one entry in the Activity', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const film = await newProject(core)
  const style = await film.add('text', 'Style', 'rain')
  const heard: number[] = []
  core.onChange((change) => heard.push(change.revision))
  const { revision } = await core.snapshot()
  const id = crypto.randomUUID()
  const outcome = await core.runTogether(AGENT, [
    { action: 'add_node', input: { id, projectId: film.id, kind: 'image', name: 'Anna', x: 0, y: 0 } },
    { action: 'link', input: { from: style, to: id } },
    { action: 'write_text', input: { id, text: 'red coat' } },
  ])
  expect(outcome).toMatchObject({ ok: true, change: { revision: revision + 1 }, result: [{ id }, { id: expect.any(String) as string }, undefined] })
  expect(heard).toEqual([revision + 1])
  const [entry] = await core.activity()
  expect(entry).toMatchObject({
    projectId: film.id, actor: AGENT, actions: ['add_node', 'link', 'write_text'], summary: 'add Anna and 2 more changes',
  })
  // The Node is there once, as it is in the end.
  expect(entry!.changes.map(({ table, after }) => [table, (after as { text?: string }).text])).toEqual([['nodes', 'red coat'], ['links', undefined]])
  await core.close()
  expect(await film.links(await openTestCore(folder))).toEqual(['Style > prompt of Anna'])
})

it('changes nothing when one of them fails', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const before = [await core.snapshot(), await core.activity()]
  const together = async (...asked: [string, unknown][]) => {
    const outcome = await core.runTogether(USER, asked.map(([action, input]) => ({ action, input })))
    return outcome.ok ? 'accepted' : outcome.reason
  }
  expect(await together(['generate', { id: anna, credits: ENOUGH }], ['delete_nodes', { ids: [anna] }], ['write_text', { id: anna, text: 'x' }])).toBe('This Node no longer exists.')
  expect(await together(['rename_node', { id: anna, name: 'x' }], ['write_text', { id: anna }])).toBe('"text" is missing.')
  expect(await together()).toBe('Give at least one Action.')
  expect([await core.snapshot(), await core.activity()]).toEqual(before)
  expect(fake.sent).toEqual([])
})

it('says which of them was refused, unless it is about all of them', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const add = (projectId: string) => ({ action: 'add_node', input: { projectId, kind: 'text', x: 0, y: 0 } })
  expect(await core.runTogether(USER, [add(film.id), add('gone')])).toEqual({ ok: false, reason: 'This Project no longer exists.', refusedAt: 1 })
  expect(await core.runTogether(USER, [add(film.id), add(film.id), { action: 'link', input: {} }])).toEqual({ ok: false, reason: '"from" is missing.', refusedAt: 2 })
  expect(await core.runTogether(USER, [add('gone')])).toEqual({ ok: false, reason: 'This Project no longer exists.' })
})

it('refuses to change several Projects, or a Project and Model groups, as one', async () => {
  const core = await openTestCore()
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  const add = (projectId: string) => ({ action: 'add_node', input: { projectId, kind: 'text', x: 0, y: 0 } })
  const reason = 'Actions sent as one must all change the same Project, or all change Model groups.'
  expect(await core.runTogether(USER, [add(film.id), add(other.id)])).toEqual({ ok: false, reason })
  expect(await core.runTogether(USER, [add(film.id), { action: 'delete_model_group', input: { id: 'anime' } }])).toEqual({ ok: false, reason })
  expect((await film.board()).nodes).toEqual([])
})

it('refuses an id that is already used', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const id = await film.add('text', 'Style', 'rain')
  await expect(accepted(core, 'add_node', { id, projectId: film.id, kind: 'text', x: 0, y: 0 })).rejects.toThrow('This id is already used.')
  expect((await film.node(id)).text).toBe('rain')
})
