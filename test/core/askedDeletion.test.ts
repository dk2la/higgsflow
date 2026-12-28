import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ask, stands } from './asking'
import { macWithTrash, projectNames, visible } from './deleting'
import { AGENT, newProject, USER } from './helper'

it('asks before an Agent deletes a Project, and touches nothing of it until the user approves', async () => {
  const { core, files, trash } = await macWithTrash()
  const film = await newProject(core, 'Film')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.picture(anna, 'portrait.png')
  const before = [await core.snapshot(), await core.activity(), await visible(files), await visible(join(files, 'Film'))]
  const approval = await ask(core, [['delete_project', { id: film.id }]])
  expect(approval).toMatchObject({ about: 'deletion', project: { id: film.id, name: 'Film' }, runs: [], results: 0, credits: 0, others: 0 })
  expect(await ask(core, [['delete_project', { id: film.id }]])).toEqual(approval)
  // Not even the export is written.
  expect([await core.snapshot(), await core.activity(), await visible(files), await visible(join(files, 'Film'))]).toEqual(before)

  expect(core.decline(USER, approval.id, null)).toEqual({ ok: true })
  expect(await projectNames(core)).toContain('Film')
  const next = await ask(core, [['delete_project', { id: film.id }]])
  // What is done in it meanwhile is deleted with it, as when the user deletes it.
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  expect(await core.approve(USER, next.id)).toEqual({ ok: true })
  expect(await projectNames(core)).not.toContain('Film')
  expect(await visible(join(trash, 'Film'))).toEqual(['Anna.png', 'Film.higgsflow'])
  expect((await core.activity(1))[0]).toMatchObject({ actor: AGENT, actions: ['delete_project'], summary: 'delete Film' })
  expect(stands(core, next)).toMatchObject({ end: { state: 'done', step: null } })
})
