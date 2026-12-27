import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import type { Core } from '../../src/core'
import { stepsOf } from '../../src/shared/changes'
import { newProject, USER } from './helper'

/** What the tests of undo share. */

export const rowsOf = async (core: Core) => (await core.snapshot()).rows
/** What would be undone and redone in a Project, or with `null` in the Model groups. */
export async function next(core: Core, projectId: string | null) {
  const steps = stepsOf((await core.snapshot()).steps, projectId)
  return [steps.undo?.summary ?? null, steps.redo?.summary ?? null]
}
export async function undo(core: Core, projectId: string | null, actor = USER) {
  const outcome = await core.undo(actor, projectId)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { nodeIds: string[] }
}
export async function redo(core: Core, projectId: string | null, actor = USER) {
  const outcome = await core.redo(actor, projectId)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { nodeIds: string[] }
}

/** Changes the data while no core has it open, for what an older version left or damage. */
export async function inDatabase(folder: string, sql: string): Promise<void> {
  const database = await PGlite.create(join(folder, 'database'))
  await database.exec(sql)
  await database.close()
}

/** A Project where every Action has something to change. */
export async function fullProject(core: Core) {
  const film = await newProject(core)
  const text = await film.add('text', 'Style', 'rain')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const max = await film.add('image', 'Max', 'beard', 'gpt_image_2_5')
  const scene = await film.add('video', 'Scene', 'slow push', 'kling3_0')
  const portrait = await film.picture(anna, 'portrait.png')
  const second = await film.picture(max, 'second.png')
  await film.act('link', { from: text, to: anna })
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  await film.act('put_in_port', { nodeId: scene, resultId: portrait, port: 'end_image' })
  await film.act('change_setting', { id: scene, name: 'duration', value: 5 })
  return { film, text, anna, max, scene, portrait, second, link: (await film.board()).links[1]!.id }
}
