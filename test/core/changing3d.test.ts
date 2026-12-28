import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { Refusal, Unclear, type CoreOptions, type RecentJob } from '../../src/core'
import { cubeGlb } from '../media/models3d'
import { recordedModel } from '../standIn'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, openTestCore, testGenerator, USER } from './helper'
import { jobsOf, notFound, usedIn } from './uploads'

/** A Node that changes a 3D model, such as one that gives it bones: Higgsfield's CLI takes the address of a model, and cannot upload one. */
beforeEach(() => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => logged.mockRestore()
})

const MODELS = ['tripo_3d', '3d_rigging'].map(recordedModel)
const ALL_MODELS = { list: async () => MODELS, get: async (id: string) => MODELS.find((model) => model.id === id)! }
const GLB = `data:model/gltf-binary;base64,${cubeGlb().toString('base64')}`

/** A Project with a Robot that Higgsfield generated and the user kept, linked into a Node that gives it bones. */
async function rigged(options: CoreOptions = {}) {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator, models: ALL_MODELS, ...options })
  await core.refreshModels()
  const film = await newProject(core)
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  await film.generate(robot)
  await fake.finish('Robot', [{ name: 'a.glb', src: GLB }, { name: 'skin.png', src: 'data:image/png,skin' }])
  await expect.poll(() => film.results()).toEqual(['Robot: new'])
  const { id: made, file } = (await film.board()).results[0]!
  await film.act('keep_result', { id: made })
  const rig = await film.add('3d', 'Bones', '', '3d_rigging')
  await film.act('link', { from: robot, to: rig })
  return { folder, fake, core, film, robot, rig, made, path: join(folder, 'files', 'Film', file!) }
}

it('gives Higgsfield the address its model has now, asks for it before each Job, and keeps it nowhere', async () => {
  const { fake, core, film, rig, made } = await rigged()
  const asked: string[] = []
  fake.answers.address = async (job) => { asked.push(job); return `https://example.com/robot.glb?key=secret-${asked.length}` }
  expect(await core.price(rig)).toEqual({ credits: 2 })
  expect(asked).toEqual([])
  await film.generate(rig)
  await expect.poll(() => fake.sent).toHaveLength(2)
  await fake.finish('Bones', [{ name: 'b.glb', src: GLB }])
  await expect.poll(() => film.results()).toEqual(['Robot: kept', 'Bones: new'])
  // A copy is the same model.
  const { resultId: copy } = await accepted<{ resultId: string }>(core, 'put_result_on_board', { id: made, x: 0, y: 0 })
  const again = await film.add('3d', 'Again', '', '3d_rigging')
  await film.act('put_in_port', { nodeId: again, resultId: copy })
  await film.generate(again)
  await expect.poll(() => fake.sent).toHaveLength(3)
  expect(fake.sentFiles.slice(1)).toEqual([{ [made]: 'https://example.com/robot.glb?key=secret-1' }, { [copy]: 'https://example.com/robot.glb?key=secret-2' }])
  expect(asked).toEqual(['job-1', 'job-1'])
  expect(fake.uploaded).toEqual([])
  expect(await usedIn(core)).toBe(6)
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  for (const kept of [JSON.stringify([await core.snapshot(), await core.activity()]), await readFile(path, 'latin1')]) expect(kept).not.toMatch(/example\.com|secret/)
})

it('still knows its model after a restart, and in a Project that was exported and imported', async () => {
  const { folder, fake, core, film, rig, made } = await rigged()
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  await core.close()
  const again = await openTestCore(folder, { generator: fake.generator, models: ALL_MODELS })
  await again.refreshModels()
  const { id: imported } = await accepted<{ id: string }>(again, 'import_project', { path })
  const { nodes, results } = (await again.snapshot()).rows
  const copy = { rig: nodes.find((node) => node.projectId === imported && node.name === 'Bones')!.id, made: results.find((result) => result.projectId === imported)!.id }
  for (const [index, [node, model]] of ([[rig, made], [copy.rig, copy.made]] as const).entries()) {
    await accepted(again, 'generate', { id: node, credits: ENOUGH })
    await expect.poll(() => fake.sent).toHaveLength(index + 2)
    expect(fake.sentFiles.at(-1)).toEqual({ [model]: 'https://example.com/job-1.glb' })
  }
  expect(fake.uploaded).toEqual([])
})

it('sends nothing for a model that Higgsfield does not have, and does not try to upload it', async () => {
  const { fake, core, film, rig, path } = await rigged()
  const reason = '"Robot/a.glb" is not on Higgsfield as it is here, and its CLI cannot upload 3D models. Use one that was generated in this workspace.'
  const refused = async () => {
    const before = (await jobsOf(core)).length
    await film.generate(rig)
    await expect.poll(async () => (await jobsOf(core)).slice(before)).toMatchObject([{ state: 'failed', sentAt: null, reason }])
  }
  fake.answers.workspace = async () => 'another'
  await refused()
  fake.answers.workspace = async () => 'studio'
  // Another program changed it.
  await writeFile(path, cubeGlb({ front: Buffer.from('new') }))
  await refused()
  expect([fake.sent.length, fake.uploaded]).toEqual([1, []])
  expect(await usedIn(core)).toBe(2)
})

it('says why the address of a model could not be found out, and sends nothing', async () => {
  const { fake, core, film, rig } = await rigged()
  fake.answers.address = () => Promise.reject(new Refusal('No connection to Higgsfield.'))
  await film.generate(rig)
  await expect.poll(async () => (await jobsOf(core)).at(-1)).toMatchObject({
    state: 'failed', sentAt: null, reason: 'Higgsfield did not say where "Robot/a.glb" is. No connection to Higgsfield.',
  })
  expect(fake.sent).toHaveLength(1)
  fake.answers.address = async () => 'https://example.com/robot.glb'
  await film.generate(rig)
  await expect.poll(() => fake.sent).toHaveLength(2)
})

it('asks for the address once more when Higgsfield finds nothing there, and still knows the model afterwards', async () => {
  const { fake, core, film, rig, made } = await rigged()
  let asked = 0
  fake.answers.address = async () => `https://example.com/${++asked}.glb`
  fake.answers.send = async (_order, files) => (files[made] === 'https://example.com/1.glb' ? notFound() : `job-${fake.sent.length}`)
  await film.generate(rig)
  await expect.poll(async () => (await jobsOf(core)).at(-1)).toMatchObject({ state: 'accepted', higgsfieldId: 'job-3' })
  expect(fake.sentFiles.slice(1)).toEqual([{ [made]: 'https://example.com/1.glb' }, { [made]: 'https://example.com/2.glb' }])
  expect([fake.uploaded, await usedIn(core)]).toEqual([[], 4])
})

it('refuses a model of the user’s own on the Node, before anything is asked', async () => {
  const { fake, core, film, robot, rig } = await rigged()
  const own = join(await emptyFolder(), 'mine.glb')
  await writeFile(own, cubeGlb())
  await film.act('unlink', { ids: [(await film.board()).links[0]!.id] })
  const { id } = await film.act('add_file', { nodeId: robot, path: own })
  await film.act('put_in_port', { nodeId: rig, resultId: id })
  expect(await core.run(USER, 'generate', { id: rig, credits: ENOUGH })).toMatchObject({
    ok: false, reason: expect.stringContaining('is a file of your own, and Higgsfield’s CLI cannot upload 3D models. Use one that Higgsfield generated.'),
  })
  expect([fake.sent.length, fake.uploaded]).toEqual([1, []])
})

it('finds a Job that nobody knows about, although Higgsfield names only the address of the model it changed', async () => {
  const { fake, core, film, rig } = await rigged({ now: Date.now })
  fake.answers.send = () => Promise.reject(new Unclear('The connection was lost.'))
  const { id: run } = await film.generate(rig)
  await expect.poll(async () => (await jobsOf(core)).at(-1)).toMatchObject({ state: 'unclear' })
  const listed = (id: string, files: string[]): RecentJob => (
    { id, modelId: '3d_rigging', modelName: 'Rigging', madeAt: Date.now(), state: 'finished', values: { model_url: 'https://example.com/another.glb' }, files, picture: null })
  fake.answers.recent = async () => ({ isAll: true, jobs: [listed('only the address', []), listed('also a picture', ['upload-1'])] })
  const found = await core.lookForJobs(run)
  expect('jobs' in found && found.jobs.map(({ id }) => id).toSorted()).toEqual(['also a picture', 'only the address'])
})
