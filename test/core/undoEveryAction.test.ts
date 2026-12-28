import { expect, it } from 'vitest'
import { listActions } from '../../src/core'
import { CASES, forEveryAction } from './everyAction'
import { AGENT, newDataFolder, openTestCore, USER } from './helper'
import { fullProject, next, redo, rowsOf, undo } from './undoing'

it.each(listActions())('asks before an Agent does $name if that spends Credits or deletes a Project, and takes back and brings back exactly what it changed, or leaves it alone', async ({ name, undoable, needsApproval, userOnly }) => {
  const prepare = CASES[name as keyof typeof CASES]
  expect(prepare, `Add a case for "${name}" to CASES in everyAction.ts`).toBeDefined()
  const folder = await newDataFolder()
  const { fake, options } = forEveryAction()
  let core = await openTestCore(folder, options)
  await core.refreshVoices()
  const full = { ...(await fullProject(core)), core, fake }
  const input = await prepare(full)
  const [before, waiting] = [await rowsOf(core), await next(core, full.film.id)]
  const outcome = await core.run(userOnly ? USER : AGENT, name, input)
  const approval = outcome.ok ? undefined : outcome.approval
  if (approval) {
    expect([await rowsOf(core), fake.sent]).toEqual([before, []])
    expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  } else expect(outcome).toMatchObject({ ok: true })
  const after = await rowsOf(core)
  if (name === 'export_project') expect(after).toEqual(before)
  else expect(after).not.toEqual(before)
  const isNew = ({ id }: { id: string }) => !before.runs.some((run) => run.id === id)
  const [spends, deletes] = [after.runs.some((run) => run.state === 'running' && isNew(run)), after.projects.length < before.projects.length]
  expect(needsApproval, `Give "${name}" the \`needsApproval\` that fits: Agents may not do such a thing by themselves`)
    .toBe(spends ? 'credits' : deletes ? 'deletion' : undefined)
  expect(approval !== undefined, `An Agent did "${name}" without asking the user, or asked for nothing`).toBe(!userOnly && (spends || deletes))
  if (!undoable) {
    // Nothing can be undone in a Project that is gone.
    expect(await next(core, full.film.id)).toEqual(name === 'delete_project' ? [null, null] : waiting)
    return
  }
  const [entry] = await core.activity(1)
  const { projectId, summary } = entry!
  expect(await next(core, projectId)).toEqual([summary, null])
  await undo(core, projectId)
  expect(await rowsOf(core)).toEqual(before)
  await core.close()
  core = await openTestCore(folder, options)
  expect((await next(core, projectId))[1]).toBe(summary)
  await redo(core, projectId)
  expect(await rowsOf(core)).toEqual(after)
  await undo(core, projectId)
  expect(await rowsOf(core)).toEqual(before)
})
