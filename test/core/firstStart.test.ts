import { expect, it } from 'vitest'
import { boardOf } from '../../src/shared/boardOf'
import { accepted, newDataFolder, openTestCore, USER } from './helper'

it('starts with an example Project that can be used at once', async () => {
  const core = await openTestCore()
  const { rows, revision } = await core.snapshot()
  expect(rows.projects.map((project) => project.name)).toEqual(['Example: rainy city'])
  const { nodes, links, results } = boardOf(rows, rows.projects[0]!.id)
  expect(nodes.map((node) => node.name)).toEqual(['Characters', 'Anna', 'Max', 'Scenario', 'Scene 1'])
  expect(links).toHaveLength(5)
  expect(results.map((result) => `${result.name}: ${result.status}`)).toEqual(['Anna: kept', 'Anna: new', 'Max: new'])
  expect(await core.picture(results[0]!.pictureId!)).toMatch(/^data:image\/svg/)
  // Nobody made it, so there is nothing to undo.
  expect(revision).toBe(0)
  expect(await core.activity()).toEqual([])

  const scene = nodes.at(-1)!
  expect(await core.run(USER, 'generate', { id: scene.id })).toMatchObject({ ok: false, reason: 'Keep a result in "Max" first.' })
})

it('creates the example only once', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const [example] = (await core.snapshot()).rows.projects
  await accepted(core, 'rename_project', { id: example!.id, name: 'Mine now' })
  await core.close()
  const { rows } = await (await openTestCore(folder)).snapshot()
  expect(rows.projects.map((project) => project.name)).toEqual(['Mine now'])
})
