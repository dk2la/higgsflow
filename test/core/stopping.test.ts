import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Model } from '../../src/shared/types'
import { ask, filmWithAnna, runs, stands } from './asking'
import { macWithTrash, projectNames, visible, whileExporting } from './deleting'
import { accepted, AGENT, emptyFolder, newProject, openTestCore, USER } from './helper'

const OTHER: typeof AGENT = { kind: 'agent', name: 'Claude Code 2' }

const STOPPED = 'The user stopped you in HiggsFlow, so nothing you ask for is done. Do not try again or look for another way: tell them so, and wait until they say that you may go on.'

it('refuses all that a stopped Agent asks for, and nobody else, until the user lets it continue', async () => {
  const { core, film, anna } = await filmWithAnna()
  const rename = { id: anna, name: 'Hanna' }
  const first = await core.run(AGENT, 'rename_node', rename)
  if (!first.ok) throw new Error(first.reason)
  await core.stopAgent(AGENT.name)
  await core.stopAgent(AGENT.name) // pressed twice

  expect(await core.run(AGENT, 'rename_node', { id: anna, name: 'Anne' })).toEqual(refused)
  expect(await core.runTogether(AGENT, [{ action: 'rename_node', input: rename }, { action: 'delete_nodes', input: { ids: [anna] } }])).toEqual(refused)
  expect(await core.undoStep(AGENT, first.entry!)).toEqual(refused)
  expect(await core.undo(AGENT, film.id)).toEqual(refused)
  expect((await film.node(anna)).name).toBe('Hanna')

  await accepted(core, 'write_text', { id: anna, text: 'blue coat' }, OTHER)
  await accepted(core, 'rename_node', { id: anna, name: 'Anna' }, USER)
  core.letAgentContinue(AGENT.name)
  await accepted(core, 'rename_node', { id: anna, name: 'Anne' }, AGENT)
  expect(await film.node(anna)).toMatchObject({ name: 'Anne', text: 'blue coat' })
})

it('declines what the Agent waits for, and leaves alone what other Agents wait for and the Runs that began', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const [max, tram] = [await film.add('image', 'Max', 'beard'), await film.add('image', 'Tram', 'yellow')]
  const generate = (id: string, agent: typeof AGENT = AGENT) => ask(core, [['generate', { id, credits: 2 }]], agent)
  expect(await core.approve(USER, (await generate(anna)).id)).toEqual({ ok: true })
  const mine = [await generate(max), await generate(tram)]
  const others = await generate(max, OTHER)
  await core.stopAgent(AGENT.name)

  expect(core.approvals()).toEqual([others])
  for (const each of mine) {
    expect(stands(core, each)).toMatchObject({ end: { state: 'declined', why: 'The user stopped you before it was done.' } })
    expect(await core.approve(USER, each.id)).toEqual({ ok: false, reason: 'No Agent waits for this any more.' })
  }
  expect(await core.approve(USER, others.id)).toEqual({ ok: true })
  await fake.finish('Max')
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(expect.arrayContaining(['Anna: new', 'Max: new']))
  expect((await runs(core)).map(({ state }) => state)).toEqual(['done', 'done'])
  expect(fake.sent.map(({ name }) => name).sort()).toEqual(['Anna', 'Max'])
})

/** Something that goes on until the test says so. */
function held<Result>(result: Result) {
  const began = Promise.withResolvers<void>()
  const end = Promise.withResolvers<Result>()
  return { began: began.promise, letGo: () => end.resolve(result), wait: () => { began.resolve(); return end.promise } }
}
const refused = { ok: false, reason: STOPPED }

it('gives up at once what waits for a price, also when the user has approved it, and never asks for it later', async () => {
  const { fake, core, film, anna } = await filmWithAnna()
  const price = held({ credits: 2 })
  const approval = await ask(core, [['generate', { id: anna, credits: 2 }]])
  const max = await film.add('image', 'Max', 'beard')
  fake.answers.price = price.wait
  const before = await core.snapshot()
  const [asking, approving] = [core.run(AGENT, 'generate', { id: max, credits: 2 }), core.approve(USER, approval.id)]
  await vi.waitFor(() => expect(fake.asked).toHaveLength(3))
  await core.stopAgent(AGENT.name)

  expect(await asking).toEqual(refused)
  expect(await approving).toEqual({ ok: false, reason: 'Claude Code was stopped before it was done, so nothing was changed.' })
  expect(stands(core, approval)).toMatchObject({ end: { state: 'declined', why: 'The user stopped you before it was done.' } })
  // Letting it continue does not bring back what was given up.
  core.letAgentContinue(AGENT.name)
  price.letGo()
  await film.act('rename_node', { id: max, name: 'Max' })
  expect(core.approvals()).toEqual([])
  expect(await core.snapshot()).toEqual(before)
  expect(fake.sent).toEqual([])
})

it('gives up what waits for the description of a Model', async () => {
  const description = held<Model>({ id: 'veo3_1', name: 'Veo 3.1', kind: 'video', rules: [], params: [] })
  const core = await openTestCore(undefined, { models: {
    list: async () => [{ id: 'kling3_0', name: 'Kling v3.0', kind: 'video' }, { id: 'veo3_1', name: 'Veo 3.1', kind: 'video' }],
    get: (id) => (id === 'veo3_1' ? description.wait() : Promise.reject(new Error('offline'))),
  } })
  await core.refreshModels()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene', 'rain')
  const anna = await film.add('image', 'Anna')
  const changing = core.runTogether(AGENT, [
    { action: 'choose_model', input: { id: scene, modelId: 'veo3_1' } }, { action: 'link', input: { from: anna, to: scene, port: 'start_image' } },
  ])
  await description.began
  await core.stopAgent(AGENT.name)
  expect(await changing).toEqual(refused)
  description.letGo()
  expect((await film.node(scene)).modelId).toBe('kling3_0')
})

it('leaves nothing of a file that is being written, and notes no error', async () => {
  const noted = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => noted.mockRestore())
  const folder = await emptyFolder()
  const free = held(1e12)
  let isExporting = false
  const core = await openTestCore(undefined, { freeSpace: async () => (isExporting ? free.wait() : 1e12) })
  const film = await newProject(core)
  await film.picture(await film.add('image', 'Anna'), 'portrait.png')
  isExporting = true
  const exporting = core.run(AGENT, 'export_project', { id: film.id, path: join(folder, 'Film.higgsflow') })
  await free.began
  const stopping = core.stopAgent(AGENT.name)
  free.letGo()
  await stopping
  expect(await exporting).toEqual(refused)
  expect(await readdir(folder)).toEqual([])
  expect(noted).not.toHaveBeenCalled()
})

it('finishes what is being saved at that moment, and has stopped only then', async () => {
  const moving = held(undefined)
  const trash = await emptyFolder()
  const { core } = await macWithTrash({ moveToTrash: async (path) => { await moving.wait(); await rename(path, join(trash, 'Film')) } })
  const film = await newProject(core, 'Film')
  const approval = await ask(core, [['delete_project', { id: film.id }]])
  const deleting = core.approve(USER, approval.id)
  await moving.began
  let isGone = false
  const stopping = core.stopAgent(AGENT.name).then(async () => { isGone = !(await projectNames(core)).includes('Film') })
  moving.letGo()
  await stopping
  expect(isGone).toBe(true)
  expect(await deleting).toEqual({ ok: true })
  expect(stands(core, approval)).toMatchObject({ end: { state: 'done' } })
  expect(await projectNames(core)).not.toContain('Film')
  expect(await visible(join(trash, 'Film'))).toEqual(['Film.higgsflow'])
})

it('says that an export was done if its file was there before the Agent was stopped', async () => {
  const folder = await emptyFolder()
  const busy = held(1e12)
  let renaming: Promise<unknown> | undefined
  const core = await openTestCore(undefined, { async freeSpace(at) {
    if (at !== folder) return renaming ? busy.wait() : 1e12
    // From now on something else is being saved, so the export has to wait after its file was written.
    renaming = core.run(USER, 'rename_project', { id: film.id, name: 'Clip' })
    await busy.began
    return 1e12
  } })
  const film = await newProject(core)
  const exporting = core.run(AGENT, 'export_project', { id: film.id, path: join(folder, 'Film.higgsflow') })
  await expect.poll(() => readdir(folder)).toEqual(['Film.higgsflow'])
  const stopping = core.stopAgent(AGENT.name)
  busy.letGo()
  await stopping
  expect(await exporting).toMatchObject({ ok: true })
  await renaming
})

it('leaves a Project as it was when the Agent is stopped before the deletion the user approved is through', async () => {
  let stopping: Promise<void> | undefined
  const { core, files, trash } = await macWithTrash({ freeSpace: whileExporting(async () => { stopping = core.stopAgent(AGENT.name) }) })
  const film = await newProject(core, 'Film')
  await film.picture(await film.add('image', 'Anna', 'red coat'), 'portrait.png')
  const before = await core.snapshot()
  const approval = await ask(core, [['delete_project', { id: film.id }]])
  expect(await core.approve(USER, approval.id)).toEqual({ ok: false, reason: 'Claude Code was stopped before it was done, so nothing was changed.' })
  await stopping
  expect((await core.snapshot()).rows).toEqual(before.rows)
  expect([await visible(join(files, 'Film')), await visible(trash)]).toEqual([['Anna.png'], []])
  expect(core.approvals()).toEqual([])
})
