import { join } from 'node:path'
import { expect, it } from 'vitest'
import { restoreBackup } from '../../src/core'
import { ask, left } from './asking'
import { damage, HOUR, problemOf } from './backupHelper'
import { macWithTrash, projectNames } from './deleting'
import { accepted, AGENT, emptyFolder, newDataFolder, newProject, NOON, openTestCore, testGenerator, USER } from './helper'

it('has the user decide about deleting a Project whatever its Budget is, and keeps the Budget out of Project files', async () => {
  const { core } = await macWithTrash()
  const film = await newProject(core, 'Film')
  await film.act('set_budget', { id: film.id, credits: 500 })
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const approval = await ask(core, [['delete_project', { id: film.id }]])
  expect(await projectNames(core)).toContain('Film')
  await core.approve(USER, approval.id)
  expect(await projectNames(core)).not.toContain('Film')
  // Also when an Agent brings it back.
  const { id } = await accepted<{ id: string }>(core, 'import_project', { path }, AGENT)
  expect(await left(core, id)).toBeNull()
})

it('ends the Budget when a backup is restored, because nobody knows what was taken from it since', async () => {
  const folder = await newDataFolder()
  const { generator, followed } = testGenerator()
  const first = await openTestCore(folder, { generator })
  const film = await newProject(first)
  await film.act('set_budget', { id: film.id, credits: 10 })
  await accepted(first, 'generate', { id: await film.add('image', 'Anna', 'red coat'), credits: 2 }, AGENT)
  // What was not sent by the time the app quits would go back to the Budget.
  await expect.poll(() => followed).toHaveLength(1)
  await first.close()
  // Opening the app again leaves it alone, and makes the backup.
  const second = await openTestCore(folder, { generator, now: () => NOON + HOUR })
  expect(await left(second, film.id)).toBe(8)
  await second.close()
  await damage(join(folder, 'database'))
  await restoreBackup(folder, (await problemOf(folder)).backup!)
  expect(await left(await openTestCore(folder), film.id)).toBeNull()
})
