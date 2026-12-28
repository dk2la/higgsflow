import { cp, readFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { isOutdated } from '../../src/shared/board'
import { creditsUsed } from '../../src/shared/runs'
import { SAMPLE_MODELS } from '../../src/shared/sampleModels'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, openTestCore, refused, testGenerator, USER } from './helper'

const model = (id: string) => SAMPLE_MODELS.find((each) => each.id === id)!

it('brings Results that remember how they were made, and are Outdated as before after opening again', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const style = await film.add('text', 'Style', 'rain')
  const anna = await film.add('image', 'Anna', 'red coat')
  const max = await film.add('image', 'Max', 'beard')
  for (const to of [anna, max]) await film.act('link', { from: style, to })
  await film.act('change_setting', { id: anna, name: 'aspect_ratio', value: '16:9' })
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  await film.generate(max)
  // Changed while it runs: the Results are made from what was there when Generate was pressed.
  await film.act('write_text', { id: anna, text: 'blue coat' })
  await fake.finish('Anna', 'one')
  await fake.finish('Anna', 'two')
  // Files are written at the same time, so Results come in the order in which that is done.
  await expect.poll(() => film.results()).toEqual(['Anna: new', 'Anna: new'])
  await fake.finish('Max')
  await expect.poll(() => film.results()).toEqual(['Anna: new', 'Anna: new', 'Max: new'])
  await expect.poll(async () => (await core.snapshot()).rows.runs.map((run) => run.state)).toEqual(['done', 'done'])
  const before = await core.snapshot()
  await core.close()

  const again = await openTestCore(folder)
  expect(await again.snapshot()).toEqual(before)
  const board = await film.board(again)
  const settings = { prompt: 'rain\n\nred coat', aspect_ratio: '16:9', resolution: '1k', quality: 'low', image_references: [] }
  for (const result of board.results.slice(0, 2)) {
    expect(result).toMatchObject({
      nodeId: anna, kind: 'image', origin: 'generated', prompt: 'rain\n\nred coat', modelId: 'gpt_image_2_5', modelName: 'GPT Image 2.5',
      settings, credits: 2, seed: 7,
    })
  }
  const contents = await Promise.all(board.results.slice(0, 2).map(async ({ id }) => readFile((await again.fileOf(id))!, 'utf8')))
  expect(contents.toSorted()).toEqual(['one', 'two'])
  const outdated = (id: string) => isOutdated(board, board.nodes.find((node) => node.id === id)!, model('gpt_image_2_5'))
  expect([outdated(anna), outdated(max)]).toEqual([true, false])
})

it('puts Results where they were started from while Runs overlap', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const [film, other] = [await newProject(core), await newProject(core, 'Other')]
  await film.generate(await film.add('image', 'Anna', 'a'))
  await other.generate(await other.add('image', 'Max', 'b'))
  const clip = await film.add('video', 'Clip', 'c')
  await film.generate(clip)
  await core.useProject(other.id)
  await fake.finish('Clip')
  await expect.poll(() => film.results()).toEqual(['Clip: new'])
  await fake.finish('Max')
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Clip: new', 'Anna: new'])
  await expect.poll(() => other.results()).toEqual(['Max: new'])
  expect((await film.board()).results[0]!.nodeId).toBe(clip)
})

it('moves a Result to the Trash when its Node was deleted meanwhile', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'a')
  await film.generate(anna)
  await film.act('delete_nodes', { ids: [anna] })
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: trashed'])
})

it('records who asked for the Results', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  await accepted(core, 'generate', { id: await film.add('image', 'Anna', 'a'), credits: ENOUGH }, USER)
  await fake.finish('Anna')
  await expect.poll(async () => (await core.activity(2)).map(({ projectId, actor, actions, summary }) => [projectId, actor, actions, summary])).toEqual([
    [film.id, USER, ['receive_result'], 'receive a Result of Anna'],
    [film.id, USER, ['generate'], 'generate Anna'],
  ])
})

it('refuses with the reasons the Board shows', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const style = await film.add('text', 'Style', 'x')
  const anna = await film.add('image', 'Anna')
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  expect(await core.run(USER, 'generate', { id: scene, credits: ENOUGH })).toEqual({
    ok: false,
    reason: 'Keep a result in "Anna" first. Write a prompt or link a text.',
    reasons: ['Keep a result in "Anna" first.', 'Write a prompt or link a text.'],
  })
  expect(await refused(core, 'generate', { id: style, credits: ENOUGH })).toBe('A Text Node cannot generate. Link it to a Node that can.')
  await film.act('write_text', { id: anna, text: 'red coat' })
  await film.generate(anna)
  expect(await refused(core, 'generate', { id: anna, credits: ENOUGH })).toBe('"Anna" is already generating.')
  await expect.poll(() => fake.sent).toHaveLength(1)
})

it('lets a Node generate again after a Result did not arrive, and keeps the ones that did', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'a')
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  await fake.fail('Anna')
  await fake.finish('Anna')
  await expect.poll(async () => (await core.snapshot()).rows.runs[0]!.state).toBe('failed')
  expect(await film.results()).toEqual(['Anna: new'])
  await film.generate(anna)
  expect(logged).toHaveBeenCalledOnce()
  logged.mockRestore()
})

it('generates only as many of its variants as are asked for, such as those that did not arrive', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('change_variants', { id: anna, variants: 3 })
  expect(await refused(core, 'generate', { id: anna, credits: 8, count: 4 })).toBe('"Anna" makes 3 variants at once. Change that first to generate 4.')
  expect(await refused(core, 'generate', { id: anna, credits: 3, count: 2 })).toBe('"Anna" takes 4 credits now, not 3. Nothing was sent.')
  await film.act('generate', { id: anna, credits: 4, count: 2 })
  await fake.finish('Anna')
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new', 'Anna: new'])
  const { runs, jobs } = (await core.snapshot()).rows
  expect(runs).toMatchObject([{ count: 2, state: 'done' }])
  expect(creditsUsed(runs, jobs)).toBe(4)
  expect(fake.sent).toHaveLength(2)
  // It is still the same Node: nothing is Outdated because of it.
  const board = await film.board()
  expect(isOutdated(board, board.nodes[0]!, model(board.nodes[0]!.modelId!))).toBe(false)
})

it('saves the end of a Job again until it works, so that its Node can generate again', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  let free = 1e12
  const core = await openTestCore(undefined, { generator: fake.generator, freeSpace: async () => free })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'a')
  await film.generate(anna)
  await expect.poll(async () => (await core.snapshot()).rows.jobs[0]!.state).toBe('accepted')
  free = 0
  await fake.fail('Anna')
  await expect.poll(() => logged.mock.calls.map(([message]) => message as unknown)).toEqual([
    'A Result did not arrive', 'What became of a Job was not saved. It is tried again',
  ])
  expect((await core.snapshot()).rows.runs).toMatchObject([{ state: 'running' }])
  free = 1e12
  await expect.poll(async () => (await core.snapshot()).rows.runs[0]!.state, { timeout: 30_000 }).toBe('failed')
  await film.generate(anna)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  logged.mockRestore()
})

/** What a crash leaves: the data folder as it is at this moment, with the first core still at work on its own. */
async function crashed(folder: string): Promise<string> {
  const left = await emptyFolder()
  await cp(folder, left, { recursive: true })
  return left
}

it.each(['quits', 'crashes'])('goes on with a Run after the app %s, keeps what had arrived, and does not start it again', async (how) => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'a')
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  if (how === 'quits') await core.close()
  const left = how === 'quits' ? folder : await crashed(folder)

  const next = testGenerator()
  const again = await openTestCore(left, { generator: next.generator })
  const { rows } = await again.snapshot()
  expect(rows.runs).toMatchObject([{ state: 'running', nodeId: anna, prompt: 'a', modelName: 'GPT Image 2.5', credits: 2, count: 2 }])
  expect(await film.results(again)).toEqual(['Anna: new'])
  expect(await refused(again, 'generate', { id: anna, credits: ENOUGH })).toBe('"Anna" is already generating.')
  await next.finish('Anna')
  await expect.poll(async () => (await again.snapshot()).rows.runs.map((run) => run.state)).toEqual(['done'])
  expect(await film.results(again)).toHaveLength(2)
  expect(next.sent).toEqual([])
})

it('does not call a Run interrupted when all its Results had arrived', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  await film.generate(await film.add('image', 'Anna', 'a'))
  // Closes between the last Result and the end of its Run.
  core.onChange(({ written }) => { if (written.some(({ table }) => table === 'results')) void core.close() })
  await fake.finish('Anna')
  await expect.poll(() => core.snapshot().then(() => 'open', () => 'closed')).toBe('closed')
  const { rows } = await (await openTestCore(folder)).snapshot()
  expect(rows.results.filter((result) => result.projectId === film.id)).toHaveLength(1)
  expect(rows.runs.map((run) => run.state)).toEqual(['done'])
})

it('keeps the Credits used by a Project when Results are trashed and Nodes deleted, also after opening again', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const used = async (from = core) => {
    const { runs, jobs } = (await from.snapshot()).rows
    const own = <Each extends { projectId: string }>(rows: Each[]) => rows.filter((row) => row.projectId === film.id)
    return creditsUsed(own(runs), own(jobs))
  }
  const anna = await film.add('image', 'Anna', 'a')
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  await expect.poll(() => used()).toBe(4)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toHaveLength(1)
  const [first] = (await film.board()).results
  await film.act('put_result_on_board', { id: first!.id, x: 0, y: 0 })
  await film.act('trash_result', { id: first!.id })
  await film.act('delete_nodes', { ids: [anna] })
  expect(await used()).toBe(4)
  await core.close()
  expect(await used(await openTestCore(folder))).toBe(4)
})
