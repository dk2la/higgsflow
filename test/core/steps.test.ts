import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import type { Actor } from '../../src/shared/changes'
import { AGENT, newProject, openTestCore, USER } from './helper'

/** Does an Action that must be accepted, and gives the step it made. */
async function stepOf(core: Core, actor: Actor, action: string, input: unknown): Promise<number | undefined> {
  const outcome = await core.run(actor, action, input)
  if (!outcome.ok) throw new Error(`"${action}" was refused: ${outcome.reason}`)
  return outcome.entry
}
const reasonOf = async (asked: ReturnType<Core['run']>) => {
  const outcome = await asked
  return outcome.ok ? 'accepted' : outcome.reason
}

it('says which entry of the Activity an Action made or was added to, if any', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red')
  const newest = async () => (await core.activity(1))[0]!.id
  const typed = await stepOf(core, USER, 'write_text', { id: anna, text: 'red c' })
  expect(typed).toBe(await newest())
  expect(await stepOf(core, USER, 'write_text', { id: anna, text: 'red coat' })).toBe(typed)
  const together = await core.runTogether(AGENT, [{ action: 'rename_node', input: { id: anna, name: 'Hanna' } }, { action: 'change_variants', input: { id: anna, variants: 2 } }])
  expect(together).toMatchObject({ ok: true, entry: await newest() })
  // It is so already.
  expect(await stepOf(core, AGENT, 'rename_node', { id: anna, name: 'Hanna' })).toBeUndefined()
  // Typed, and typed back.
  const shy = await stepOf(core, AGENT, 'rename_node', { id: anna, name: 'Hann' })
  expect(shy).toBe(await newest())
  expect(await stepOf(core, AGENT, 'rename_node', { id: anna, name: 'Hanna' })).toBeUndefined()
})

it('undoes and redoes exactly the step that is named, and names the one that comes first', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const undo = (step: number) => reasonOf(core.undoStep(AGENT, step))
  const redo = (step: number) => reasonOf(core.redoStep(AGENT, step))
  const variants = (await stepOf(core, AGENT, 'change_variants', { id: anna, variants: 2 }))!
  const moved = (await stepOf(core, USER, 'move_nodes', { nodes: [{ id: anna, x: 5, y: 5 }] }))!
  const before = await film.node(anna)
  expect(await undo(variants)).toBe(`Only the newest change can be undone, and step ${variants} is not. That is step ${moved} by the user: "move Anna".`)
  // Also if it is a newer one of its own.
  const renamed = (await stepOf(core, AGENT, 'rename_node', { id: anna, name: 'Hanna' }))!
  expect(await undo(variants)).toBe(`Only the newest change can be undone, and step ${variants} is not. That is step ${renamed} by you: "rename Anna".`)
  expect(await film.node(anna)).toEqual({ ...before, name: 'Hanna' })

  expect(await core.undoStep(AGENT, renamed)).toMatchObject({ ok: true, result: { nodeIds: [anna] } })
  expect(await film.node(anna)).toEqual(before)
  expect(await undo(renamed)).toBe(`Step ${renamed} is undone already.`)
  expect(await redo(moved)).toBe(`Step ${moved} is not undone.`)
  // The user's own step, but named on purpose.
  expect(await undo(moved)).toBe('accepted')
  expect(await redo(renamed)).toBe(`Only what was undone last can be redone, and step ${renamed} was not. That is step ${moved} by the user: "move Anna".`)
  expect(await redo(moved)).toBe('accepted')
  await stepOf(core, USER, 'change_variants', { id: anna, variants: 3 })
  expect(await redo(renamed)).toBe(`Step ${renamed} can no longer be redone.`)
  expect(await undo(renamed)).toBe(`Step ${renamed} is undone already.`)
  expect(await film.node(anna)).toEqual({ ...before, variants: 3 })
})

it('refuses a step that cannot be undone or is not there', async () => {
  const core = await openTestCore()
  const project = crypto.randomUUID()
  const created = (await stepOf(core, AGENT, 'create_project', { id: project }))!
  expect(await reasonOf(core.undoStep(AGENT, created))).toBe(`Step ${created} cannot be undone.`)
  expect(await reasonOf(core.undoStep(AGENT, 5_000_000_000))).toBe('There is no step 5000000000.')
  expect(await reasonOf(core.redoStep(AGENT, 5_000_000_000))).toBe('There is no step 5000000000.')
  const group = (await stepOf(core, AGENT, 'delete_model_group', { id: 'anime' }))!
  expect(await reasonOf(core.undoStep(AGENT, group))).toBe('accepted')
  expect((await core.snapshot()).rows.modelGroups.some(({ id }) => id === 'anime')).toBe(true)
})
