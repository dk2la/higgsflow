import { expect, it } from 'vitest'
import { listActions } from '../../src/core'
import { accepted, AGENT, newDataFolder, NOON, openTestCore, refused } from './helper'

it('gives every Action with its input as JSON Schema', () => {
  const actions = listActions()
  expect(actions.map(({ name }) => name)).toEqual([
    'create_project', 'rename_project', 'set_budget', 'delete_project', 'export_project', 'import_project',
    'add_node', 'move_nodes', 'rename_node', 'duplicate_node', 'delete_nodes', 'write_text', 'choose_model', 'change_setting', 'choose_voice',
    'change_variants',
    'link', 'unlink', 'put_in_port', 'take_out_of_port',
    'add_file', 'keep_result', 'trash_result', 'restore_result', 'put_result_on_board', 'save_frame', 'save_view', 'generate',
    'upscale_result', 'remove_background', 'answer_unclear_job', 'fetch_again',
    'create_model_group', 'change_model_group', 'delete_model_group',
  ])
  for (const { name, description, input } of actions) {
    expect(name).toMatch(/^[a-z][a-z_]*$/)
    expect(description).not.toBe('')
    // What MCP asks of a tool's input.
    expect(input).toMatchObject({ type: 'object', additionalProperties: false })
    expect(JSON.parse(JSON.stringify(input))).toEqual(input)
  }
  expect(actions.find(({ name }) => name === 'create_model_group')!.input).toMatchObject({ required: ['name'], properties: { modelIds: { type: 'array', items: { type: 'string' } } } })
})

it('records each accepted Action once, with its actor and the rows before and after', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const { id } = await accepted<{ id: string }>(core, 'create_model_group', { name: 'Clips' })
  await accepted(core, 'change_model_group', { id, name: 'Anime clips' }, AGENT)
  await accepted(core, 'delete_model_group', { id })
  await core.close()

  const clips = { id, name: 'Clips', modelIds: [], aspectRatio: null, position: 5 }
  const renamed = { ...clips, name: 'Anime clips' }
  const row = { table: 'modelGroups', id }
  const [deleted, changed, created, ...others] = await (await openTestCore(folder)).activity()
  expect(others).toEqual([])
  expect(created).toMatchObject({
    at: NOON, actor: { kind: 'user' }, projectId: null, actions: ['create_model_group'], summary: 'create Clips', changes: [{ ...row, before: null, after: clips }],
  })
  expect(changed).toMatchObject({
    actor: AGENT, actions: ['change_model_group'], summary: 'rename Clips', changes: [{ ...row, before: clips, after: renamed }],
  })
  expect(deleted).toMatchObject({ summary: 'delete Anime clips', changes: [{ ...row, before: renamed, after: null }] })
})

it('tells listeners of each accepted Action in order, also when many are asked for at once', async () => {
  const core = await openTestCore()
  const heard: [number, string][] = []
  const stop = core.onChange(({ revision, actor }) => heard.push([revision, actor!.kind]))
  await Promise.all([
    accepted(core, 'create_model_group', { name: 'One' }),
    refused(core, 'create_model_group', { name: '' }),
    accepted(core, 'create_model_group', { name: 'Two' }, AGENT),
    accepted(core, 'create_model_group', { name: 'Three' }),
  ])
  stop()
  await accepted(core, 'create_model_group', { name: 'Four' })
  expect(heard).toEqual([[1, 'user'], [2, 'agent'], [3, 'user']])
})

it('goes on counting revisions after opening again', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  await accepted(core, 'create_model_group', { name: 'Clips' })
  await core.close()
  expect((await (await openTestCore(folder)).snapshot()).revision).toBe(1)
})

it('refuses to change anything while the disk is almost full, and works again once there is space', async () => {
  let freeSpace = 10_000_000
  const core = await openTestCore(undefined, { freeSpace: async () => freeSpace })
  const before = await core.snapshot()
  expect(await refused(core, 'delete_model_group', { id: 'anime' })).toBe(
    'The change was not saved because the disk is almost full. Free some space and try again.',
  )
  expect(await core.snapshot()).toEqual(before)
  freeSpace = 10_000_000_000
  await accepted(core, 'delete_model_group', { id: 'anime' })
})

it('says so when a change cannot be saved', async () => {
  const core = await openTestCore()
  await core.close()
  expect(await refused(core, 'delete_model_group', { id: 'anime' })).toMatch(/^The change was not saved because something went wrong\./)
})
