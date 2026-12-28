import { expect, it } from 'vitest'
import { listActions } from '../../src/core'
import { newProject, pictureFile, USER } from '../core/helper'
import { chat, entryOf, undoPart } from '../core/undoing'
import { enter, openTestServer, sharedCore, startIn } from './helper'

const shared = sharedCore()

it('has a tool for every Action that is not for the user only, as the Action describes itself', async () => {
  const { agent } = await startIn(shared(), 'Tools')
  const { tools } = await agent.client.listTools()
  for (const { name, description, input, userOnly } of listActions()) {
    const tool = tools.filter((each) => each.name === name)
    if (userOnly) expect(tool, `"${name}" is for the user only, so no Agent may get a tool for it`).toEqual([])
    else {
      expect(tool, `Agents need exactly one tool called "${name}". If only the user may do it, say \`userOnly: true\` in the Action; if another tool has this name, rename one of them`).toHaveLength(1)
      expect(tool[0]).toMatchObject({ description: expect.stringContaining(description), inputSchema: input })
    }
  }
})

interface Done<Result = { id: string }> { done: true; result: Result; step?: { id: number; summary: string } }

it('does on the Board what the user can do, as the Agent that the secret belongs to', async () => {
  const core = shared()
  const film = await newProject(core, 'Two Agents')
  const server = await openTestServer(core)
  // Both programs call themselves "some-program".
  const claude = await enter(server, (await server.connect('Claude at home')).secret)
  const codex = await enter(server, (await server.connect('Codex')).secret, '2025-06-18')

  const added = await claude.read<Done>('add_node', { projectId: film.id, kind: 'image', name: 'Anna', x: 10, y: 20 })
  const { id } = added.result
  expect(added).toEqual({ done: true, result: { id }, step: { id: expect.any(Number) as number, summary: 'add Anna' } })
  expect(await codex.read('write_text', { id, text: 'red coat' })).toEqual({ done: true, step: { id: added.step!.id + 1, summary: 'change the text of Anna' } })
  // It is so already, so there is nothing to undo.
  expect(await codex.read('rename_node', { id, name: 'Anna' })).toEqual({ done: true })
  expect(await film.node(id)).toMatchObject({ name: 'Anna', x: 10, y: 20, text: 'red coat' })
  expect((await core.activity(2)).map(({ actor, summary }) => [actor, summary])).toEqual([
    [{ kind: 'agent', name: 'Codex' }, 'change the text of Anna'], [{ kind: 'agent', name: 'Claude at home' }, 'add Anna'],
  ])
})

it('refuses with the sentence the user would see, and does nothing', async () => {
  const { core, film, agent } = await startIn(shared(), 'Refused')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const before = await core.snapshot()
  const own = await pictureFile('Film.higgsflow')
  const cases: [string, Record<string, unknown>][] = [
    ['link', { from: anna, to: anna }],
    ['rename_node', { id: 'gone', name: 'x' }],
    ['write_text', { id: anna }],
    ['add_node', { projectId: film.id, kind: 'image', x: 0, y: 0, colour: 'red' }],
    ['change_setting', { id: anna, name: 'resolution', value: '9k' }],
    ['add_file', { nodeId: anna, path: await pictureFile('notes.txt', Buffer.from('no picture')) }],
    ['export_project', { id: film.id, path: own }],
  ]
  for (const [action, input] of cases) {
    const outcome = await core.run(USER, action, input)
    expect(await agent.refused(action, input), action).toBe((outcome as { reason: string }).reason)
  }
  expect(await agent.refused('link', { from: anna, to: anna })).toBe('A Node cannot be linked to itself.')
  expect(await core.snapshot()).toEqual(before)
})

it('tells programs which tools only read, and that none needs a question of theirs', async () => {
  const { agent } = await startIn(shared(), 'Careful')
  const { tools } = await agent.client.listTools()
  const hints = (name: string) => tools.find((tool) => tool.name === name)!.annotations
  for (const name of ['read_board', 'wait_for_approval']) expect(hints(name)).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false })
  for (const name of ['delete_nodes', 'do_together', 'generate', 'delete_project']) {
    expect(hints(name)).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false })
  }
  // They say instead that HiggsFlow asks.
  expect(tools.filter(({ name, description }) => name !== 'wait_for_approval' && description!.includes('wait_for_approval')).map(({ name }) => name)).toEqual(['delete_project', 'generate', 'upscale_result', 'remove_background'])
})

it('does several Actions as one, or none of them', async () => {
  const { core, film, agent } = await startIn(shared(), 'Together')
  const [scenario, anna] = [crypto.randomUUID(), crypto.randomUUID()]
  const actions = [
    { action: 'add_node', input: { id: scenario, projectId: film.id, kind: 'text', name: 'Scenario', x: 0, y: 0 } },
    { action: 'write_text', input: { id: scenario, text: 'Rain over the harbour' } },
    { action: 'add_node', input: { id: anna, projectId: film.id, kind: 'image', name: 'Anna', x: 400, y: 0 } },
    { action: 'link', input: { from: scenario, to: anna } },
  ]
  const before = [await core.snapshot(), await core.activity()]
  expect(await agent.refused('do_together', { actions: [...actions, { action: 'rename_node', input: { id: 'gone', name: 'x' } }] }))
    .toBe('This Node no longer exists. That was Action 5 of 5, and none of them was done.')
  expect(await agent.refused('do_together', { actions: [{ action: 'paint', input: {} }, ...actions] }))
    .toBe('There is no Action called "paint". That was Action 1 of 5, and none of them was done.')
  expect(await agent.refused('do_together', { actions: [] })).toBe('Give at least one Action.')
  expect(await agent.refused('do_together', { actions: [{ action: 'link' }] })).toBe('"actions.0.input" is missing.')
  expect(await agent.refused('do_together', { actions: Array(201).fill(actions[0]) })).toBe('Send at most 200 Actions as one.')
  expect([await core.snapshot(), await core.activity()]).toEqual(before)

  const done = await agent.read<{ results: unknown[]; step: { id: number } }>('do_together', { actions })
  const [link] = (await film.board()).links
  expect(done).toEqual({ done: true, results: [{ id: scenario }, null, { id: anna }, { id: link!.id }], step: { id: done.step.id, summary: 'add Scenario and 3 more changes' } })
  expect(await film.links()).toEqual(['Scenario > prompt of Anna'])
  const [entry, older] = await core.activity(2)
  expect(entry).toMatchObject({ id: done.step.id, actor: { kind: 'agent', name: 'Codex' }, actions: ['add_node', 'write_text', 'add_node', 'link'] })
  expect(older).toMatchObject({ actions: ['create_project'] })
})

it('undoes and redoes the step it names, and nothing the user did since', async () => {
  const { film, agent } = await startIn(shared(), 'Undo')
  const { result: { id }, step } = await agent.read<Done>('add_node', { projectId: film.id, kind: 'text', name: 'Style', x: 0, y: 0 })
  for (const input of [{}, { step: 'the last' }]) expect(await agent.refused('undo', input)).toBe('Say which step you mean: give its number.')
  expect(await agent.read('undo', { step: step!.id })).toEqual({ done: true })
  expect((await film.board()).nodes).toEqual([])
  expect(await agent.read('redo', { step: step!.id })).toEqual({ done: true, changedNodes: [id] })
  await film.act('write_text', { id, text: 'my own words' })
  const refusal = await agent.refused('undo', { step: step!.id })
  expect(refusal).toMatch(/^Only the newest change can be undone, and step \d+ is not\. That is step \d+ by the user: "change the text of Style"\.$/)
  expect((await film.node(id)).text).toBe('my own words')
  expect(await agent.refused('redo', { step: step!.id })).toBe(`Step ${step!.id} is not undone.`)
})

it('says where a step that reached several Projects stays, because something else was done there since', async () => {
  const core = shared()
  const { film, agent } = await startIn(core, 'Several')
  const song = await newProject(core, 'Several more')
  const [style, chorus] = [await film.add('text', 'Style'), await song.add('text', 'Chorus')]
  for (const id of [style, chorus]) await entryOf(core, 'write_text', { id, text: 'slow' }, chat('several'))
  await undoPart(core, { message: 'several' })
  const [takenBack] = await core.activityOf(film.id, 1)
  await song.act('rename_node', { id: chorus, name: 'Verse' })
  expect(await agent.read('undo', { step: takenBack!.id })).toEqual({ done: true, changedNodes: [style], staysIn: [song.id] })
  expect([(await film.node(style)).text, (await song.node(chorus)).text]).toEqual(['slow', ''])
})

it('answers briefly however long a name is', async () => {
  const { film, agent } = await startIn(shared(), 'Long names')
  const text = await film.add('text', 'x'.repeat(100_000))
  const image = await film.add('image', 'Anna')
  expect((await agent.textOf('move_nodes', { nodes: [{ id: text, x: 1, y: 1 }] })).text.length).toBeLessThan(1000)
  const link = { from: text, to: image }
  await agent.read('link', link)
  expect((await agent.refused('link', link)).length).toBeLessThan(5000)
})
