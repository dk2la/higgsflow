import { chmod, mkdir, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Core } from '../../src/core'
import { boardOf } from '../../src/shared/boardOf'
import { isOutdated } from '../../src/shared/board'
import { creditsUsed } from '../../src/shared/runs'
import { describedModel } from '../../src/shared/models'
import { FIRST_VIEW } from '../../src/shared/view3d'
import { visible } from './deleting'
import {
  accepted, AGENT, emptyFolder, GLB, newDataFolder, newProject, openTestCore, pictureFile, PNG, refused, testGenerator, testPictures, USER, videoFile,
} from './helper'
import { archiveOf, partsOf, rebuilt, type Data, type Part } from './projectFileParts'

/** Another Mac: a core with its own data and HiggsFlow folder. */
async function anotherMac(more = {}) {
  const data = await newDataFolder()
  const files = join(data, 'files')
  const openAgain = () => openTestCore(data, more)
  return { files, openAgain, core: await openAgain() }
}

/** A Project with something of everything, and its file. */
async function exportedFilm() {
  const fake = testGenerator()
  const mac = await anotherMac({ generator: fake.generator })
  const { core, files } = mac
  const film = await newProject(core, 'Film: rain')
  const style = await film.add('text', 'Style', 'soft light')
  const anna = await film.add('image', 'Anna', 'red coat')
  const scene = await film.add('video', 'Scene', 'Anna runs', 'seedance_2_0')
  await film.act('link', { from: style, to: anna })
  await film.act('link', { from: style, to: scene })
  await film.act('link', { from: anna, to: scene, port: 'image_references' })
  await film.act('change_setting', { id: anna, name: 'aspect_ratio', value: '16:9' })
  const portrait = await film.picture(anna, 'portrait.png')
  await film.picture(scene, 'pose.png', 'image_references')
  await film.act('put_result_on_board', { id: portrait, x: 1.5, y: -2 })
  const gone = await film.picture(anna, 'gone.png')
  await rm((await core.fileOf(gone))!)
  await film.act('trash_result', { id: gone })
  await film.act('change_variants', { id: anna, variants: 2 })
  const finish = async (id: string, name: string, times: number) => {
    await film.generate(id)
    for (let made = 0; made < times; made++) await fake.finish(name, `${name} ${made}`)
    await expect.poll(async () => (await core.snapshot()).rows.runs.at(-1)!.state).toBe('done')
  }
  await finish(anna, 'Anna', 2)
  const [first, second] = (await film.board()).results.filter(({ origin }) => origin === 'generated')
  await film.act('trash_result', { id: first!.id })
  await film.act('keep_result', { id: second!.id })
  await finish(scene, 'Scene', 1)
  const draft = await film.add('image', 'Draft', 'x')
  await finish(draft, 'Draft', 1)
  await film.act('delete_nodes', { ids: [draft] })
  // Still running when it is exported, with one Result of two.
  await film.generate(anna)
  await fake.finish('Anna', 'late')
  await expect.poll(async () => (await film.board()).results.length).toBe(9)
  await film.act('write_text', { id: scene, text: 'Anna misses the tram' })
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  return { ...mac, film, path, files }
}

/** Everything in a Project, with ids replaced by numbers in the order they appear. */
async function contentOf(core: Core, projectId: string) {
  const { rows } = await core.snapshot()
  const ownOf = <Row extends { projectId: string; position: number }>(all: Row[]) =>
    all.filter((row) => row.projectId === projectId).map((each) => { const { position: _, projectId: __, ...row } = each; return row })
  const { nodes, links, attachedAssets, runs, jobs, results } = rows
  const own = { nodes: ownOf(nodes), links: ownOf(links), attachedAssets: ownOf(attachedAssets), runs: ownOf(runs), jobs: ownOf(jobs), results: ownOf(results) }
  const numbers = new Map<string, number>()
  const text = JSON.stringify(own).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (id) => {
    if (!numbers.has(id)) numbers.set(id, numbers.size)
    return `#${numbers.get(id)}`
  })
  const files = await Promise.all(rows.results.filter((row) => row.projectId === projectId).map(async ({ id }) => {
    const path = await core.fileOf(id)
    return path && [basename(path), await readFile(path, 'latin1')]
  }))
  return { name: rows.projects.find(({ id }) => id === projectId)!.name, ...(JSON.parse(text) as typeof own), files }
}
const importFrom = async (core: Core, path: string) => (await accepted<{ id: string }>(core, 'import_project', { path })).id

it('brings a whole Project to another Mac, twice as two Projects of their own', async () => {
  const { core, film, path } = await exportedFilm()
  const original = await contentOf(core, film.id)
  expect(original.files).toHaveLength(9)
  expect(original.files.filter((file) => file === null)).toHaveLength(1)
  expect(original.runs.map(({ state }) => state)).toEqual(['done', 'done', 'done', 'running'])

  const { core: other, files, openAgain } = await anotherMac()
  const one = await importFrom(other, path)
  const two = await importFrom(other, path)
  await rm(path)
  await other.close()
  const again = await openAgain()
  // Two of the same Run are sent side by side, so either may be the first.
  expect(original.jobs.map(({ state }) => state).toSorted()).toEqual(['accepted', ...Array(5).fill('arrived')])
  const expected = {
    ...original, runs: original.runs.with(3, { ...original.runs[3]!, state: 'interrupted' }),
    // Nobody can ask for the Result that was still to come: the id of its Job belongs to the account it was sent from.
    jobs: original.jobs.map((job) => ({ ...job, higgsfieldId: null, ...(job.state === 'accepted' && { state: 'failed' }) })),
  }
  for (const id of [one, two]) expect(await contentOf(again, id)).toEqual(expected)
  expect(await visible(files)).toEqual(expect.arrayContaining(['Film rain', 'Film rain 2']))
  expect(await readdir(join(files, '.unfinished')).catch(() => [])).toEqual([])

  // The same Nodes are Outdated, the same file is missing and the same Credits are used.
  const look = async (from: Core, id: string) => {
    const { rows } = await from.snapshot()
    const board = boardOf(rows, id)
    const model = (modelId: string) => describedModel(rows.models.find((each) => each.id === modelId))!
    const missing = await from.missingFiles(id)
    return {
      outdated: board.nodes.filter((node) => node.modelId && isOutdated(board, node, model(node.modelId))).map(({ name }) => name),
      missing: board.results.filter((result) => missing.some(({ resultId }) => resultId === result.id)).map(({ name, file }) => [name, file]),
      credits: creditsUsed(rows.runs.filter((run) => run.projectId === id), rows.jobs),
    }
  }
  expect(await look(core, film.id)).toEqual({ outdated: ['Scene'], missing: [['gone.png', 'Anna 2.png']], credits: 12 })
  expect(await look(again, one)).toEqual(await look(core, film.id))

  // Independent of each other, and it goes on like any other.
  const nodesOf = async (id: string) => boardOf((await again.snapshot()).rows, id).nodes
  await accepted(again, 'delete_nodes', { ids: (await nodesOf(one)).map(({ id }) => id) })
  expect(await nodesOf(one)).toEqual([])
  expect(await contentOf(again, two)).toEqual(expected)
  const anna = (await nodesOf(two)).find(({ name }) => name === 'Anna')!
  await accepted(again, 'add_file', { nodeId: anna.id, path: await pictureFile('new.png') })
  // Not the name of the missing one.
  expect((await again.snapshot()).rows.results.at(-1)!.file).toBe('Anna 6.png')
})

it('sends no Job that comes with an import', async () => {
  const { path } = await exportedFilm()
  const file = await rebuilt(path, (all) => { Object.assign(all.jobs.at(-1), { state: 'waiting', sentAt: null }) })
  const fake = testGenerator()
  const { core } = await anotherMac({ generator: fake.generator })
  const id = await importFrom(core, file)
  expect((await contentOf(core, id)).jobs.at(-1)).toMatchObject({ state: 'waiting', sentAt: null })
  const anna = (await core.snapshot()).rows.nodes.find(({ projectId, name }) => projectId === id && name === 'Anna')!
  await accepted(core, 'generate', { id: anna.id, credits: 100 })
  // Only those of the new Run.
  await expect.poll(async () => (await contentOf(core, id)).jobs.slice(-3).map(({ state }) => state)).toEqual(['waiting', 'accepted', 'accepted'])
  expect(fake.sent).toHaveLength(2)
})

it('keeps what is Outdated the same when a linked Asset is an input', async () => {
  const fake = testGenerator()
  const { core } = await anotherMac({ generator: fake.generator })
  const film = await newProject(core)
  const [anna, scene] = [await film.add('image', 'Anna'), await film.add('video', 'Scene', 'x', 'seedance_2_0')]
  const portrait = await film.picture(anna, 'a.png')
  await film.act('link', { from: anna, to: scene, port: 'image_references' })
  // A text that looks like an id stays a text.
  await film.act('write_text', { id: scene, text: portrait })
  await film.generate(scene)
  await fake.finish('Scene')
  await expect.poll(async () => (await film.board()).results.length).toBe(2)
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const id = await importFrom(core, path)
  const { rows } = await core.snapshot()
  const board = boardOf(rows, id)
  const node = board.nodes.find(({ name }) => name === 'Scene')!
  expect(node.text).toBe(portrait)
  expect(board.results.at(-1)!.prompt).toBe(portrait)
  expect(isOutdated(board, node, describedModel(rows.models.find((each) => each.id === 'seedance_2_0'))!)).toBe(false)
})

it('exports and imports a Project that never had a file, and the example', async () => {
  const { core, files } = await anotherMac()
  const empty = await newProject(core, '')
  const path = join(await emptyFolder(), 'a.higgsflow')
  await empty.act('export_project', { id: empty.id, path })
  const id = await importFrom(core, path)
  expect(id).not.toBe(empty.id)
  expect(await contentOf(core, id)).toEqual(await contentOf(core, empty.id))
  expect(await core.folderOf(id)).toBeNull()
  const before = await visible(files)
  await accepted(core, 'export_project', { id: 'example', path, replace: true })
  const example = await importFrom(core, path)
  expect((await contentOf(core, example)).files).toEqual((await contentOf(core, 'example')).files)
  expect(await visible(files)).toHaveLength(before.length + 1)
})

it('puts nothing about the user, their Mac or the Activity into the file', async () => {
  const { core, path, files } = await exportedFilm()
  const bytes = (await readFile(path)).toString('latin1')
  for (const secret of [homedir(), files, '/Users/', '/var/', 'activity', 'actor', 'Claude Code', 'create_project', 'projectId', 'apiKey', 'email', 'higgsfieldId', 'job-1']) {
    expect(bytes, secret).not.toContain(secret)
  }
  expect((await core.activity()).some(({ actions }) => actions.includes('export_project'))).toBe(false)
  expect(bytes).toContain('"format":"higgsflow-project","version":8')
})

it('records an import with who did it, and tells listeners once', async () => {
  const { path } = await exportedFilm()
  const { core } = await anotherMac()
  const heard: number[] = []
  core.onChange(({ revision, written }) => heard.push(revision, written.length))
  const { id } = await accepted<{ id: string }>(core, 'import_project', { path }, AGENT)
  expect(heard).toEqual([1, 1 + 4 + 3 + 1 + 4 + 6 + 9])
  expect(await core.activity(1)).toMatchObject([{ projectId: id, actor: AGENT, actions: ['import_project'], summary: 'import Film: rain' }])
})

it('asks for the descriptions of Models that are not known on this Mac', async () => {
  const { core } = await anotherMac()
  const film = await newProject(core)
  await film.add('image', 'Anna', '', 'z_image')
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const file = await rebuilt(path, (data) => { data.nodes[0].modelId = 'new_model' })
  const get = vi.fn(async (id: string) => ({ id, name: 'New', kind: 'image' as const, params: [], rules: [] }))
  const { core: other } = await anotherMac({ models: { list: () => Promise.reject(new Error('no')), get } })
  await importFrom(other, file)
  await expect.poll(async () => (await other.snapshot()).rows.models.some(({ id }) => id === 'new_model')).toBe(true)
  expect(get.mock.calls).toEqual([['new_model']])
})

it('refuses files that are damaged, made by hand or from a newer version, and leaves nothing behind', async () => {
  const { path } = await exportedFilm()
  const { core, files } = await anotherMac()
  const [before, folders] = [await core.snapshot(), await visible(files)]
  const DAMAGED = /^"[^"/]+" is damaged or is not a HiggsFlow Project file\. Nothing was imported\.$/
  const check = async (why: string, file: string, reason: RegExp | string = DAMAGED) => {
    expect(await refused(core, 'import_project', { path: file }), why).toMatch(reason)
    expect(await readdir(join(files, '.unfinished')).catch(() => []), why).toEqual([])
    expect(await visible(files), why).toEqual(folders)
  }
  const whole = await readFile(path)
  const written = async (bytes: Buffer) => { const file = join(await emptyFolder(), 'Bad.higgsflow'); await writeFile(file, bytes); return file }
  const replaced = (from: string, to: string) => (bytes: Buffer) => Buffer.from(bytes.toString('latin1').replaceAll(from, to), 'latin1')
  const parts = await partsOf(path)
  const data = (change: (data: Data) => void) => rebuilt(path, change)
  const withPart = (part: Part) => archiveOf([...parts, part])

  await check('newer', await data((all) => { all.version = 99; all.boards = [] }), '"Bad.higgsflow" was saved by a newer version of HiggsFlow. Update HiggsFlow to import it.')
  await check('missing', join(files, 'none.higgsflow'), '"none.higgsflow" could not be read.')
  await check('a folder', files, '"files" could not be read.')
  await check('empty', await written(Buffer.alloc(0)))
  await check('a picture', await pictureFile('a.png'))
  for (const part of [0.1, 0.5, 0.99]) await check(`cut at ${part}`, await written(whole.subarray(0, whole.length * part)))
  // One bit in a media file, and one in the data.
  for (const text of ['Scene 0', 'soft light']) await check(text, await written(replaced(text, text.replace(/.$/, '!'))(whole)))

  for (const name of ['../../../Anna.png', '/tmp/x/Anna.png', 'media/../Anna.png', 'media/a/Anna.png', 'C:/media/Anna.png', 'media\\\\..\\Anna.png']) {
    const stand = 'x'.repeat(name.length)
    await check(name, await archiveOf([...parts, { name: stand, content: PNG }], replaced(stand, name)))
  }
  await check('a symbolic link', await archiveOf(parts.map((part) => (part.name.endsWith('Anna.png') ? { ...part, content: Buffer.from('/etc/hosts'), options: { mode: 0o120777 } } : part))))
  await check('compressed', await archiveOf(parts.map((part) => ({ ...part, options: { compress: true } }))))
  await check('no Result has it', await withPart({ name: 'media/Other.png', content: PNG }))
  await check('something else', await withPart({ name: 'notes.txt', content: PNG }))
  await check('twice', await withPart(parts.at(-1)!))
  await check('no data', await archiveOf(parts.slice(1)))
  await check('not JSON', await archiveOf([{ name: 'project.json', content: Buffer.from('{') }]))
  await check('deep', await archiveOf([{ name: 'project.json', content: Buffer.from('['.repeat(1_000_000)) }]))

  const wrong: [string, (all: Data) => void][] = [
    ['another format', (all) => { all.format = 'zip' }],
    ['an unknown field', (all) => { all.nodes[0].script = 'x' }],
    ['a field missing', (all) => { delete all.results[0].seed }],
    ['an unknown kind', (all) => { all.nodes[0].kind = 'program' }],
    ['a thousand variants', (all) => { all.nodes[1].variants = 1000 }],
    ['negative Credits', (all) => { all.runs[0].credits = -5 }],
    ['a text the database cannot hold', (all) => { all.nodes[0].text = 'a\0b' }],
    ['half a letter', (all) => { all.runs[0].settings.prompt = '\ud800' }],
    ['the same id twice', (all) => { all.nodes[1].id = all.nodes[0].id }],
    ['a Link to nowhere', (all) => { all.links[0].to = 'nowhere' }],
    ...['constructor', 'toString', 'valueOf', '__proto__', 'nothing'].map(
      (port): [string, (all: Data) => void] => [`a Link to ${port}`, (all) => { all.links[0].port = port }]),
    ['an Asset in no known Port', (all) => { all.attachedAssets[0].port = 'constructor' }],
    ['a loop', (all) => { all.links.push({ id: 'l', port: 'text', from: all.links[0].to, to: all.links[0].from }) }],
    ['a Link to itself', (all) => { all.links.push({ id: 'l', port: 'text', from: all.nodes[0].id, to: all.nodes[0].id }) }],
    ['the same Link twice', (all) => { all.links.push({ ...all.links[0], id: 'l' }) }],
    ['two Assets in a Port that takes one', (all) => {
      const [first] = all.attachedAssets
      all.attachedAssets.push(...['a', 'b'].map((id, at) => ({ ...first, id, port: 'start_image', resultId: all.results[at].id })))
    }],
    ['an Asset that is not there', (all) => { all.attachedAssets[0].resultId = 'x' }],
    ['a Run that is not there', (all) => { all.results[0].runId = 'x' }],
    ['a Run that did something with no Result', (all) => { all.runs[0].action = 'upscale_result' }],
    ['a Job without its Run', (all) => { all.jobs[0].runId = 'x' }],
    ['a Job that is not there', (all) => { all.results.at(-1).jobId = 'x' }],
    ['a state nobody knows', (all) => { all.jobs[0].state = 'done' }],
    ['inputs that cannot be read', (all) => { all.runs[0].madeFrom = 'x' }],
    ...['../../.zshrc', '/etc/hosts.png', 'a/b.png', '..', '.hidden.png', 'Run me.command', 'Anna.app', 'Anna.PNG', 'x'.repeat(300) + '.png'].map(
      (file): [string, (all: Data) => void] => [file, (all) => { all.results[0].file = file }]),
    ['a name that differs only in case', (all) => { all.results.at(-1).file = 'ANNA.png' }],
    ...['Anna.png', '../Anna.png', 'Anna/../../Anna.png', 'Other/skin.png', 'Robot', 'Robot/', 'Robot//skin.png', 'Robot/.skin.png', 'Robot/run.command', 'Robot/Run.app/skin.png', '/Robot/skin.png'].map(
      (part): [string, (all: Data) => void] => [`${part} beside others`, (all) => { Object.assign(all.results[0], { file: 'Robot/scene.gltf', parts: ['Robot/scene.bin', part] }) }]),
    ['parts without a file', (all) => { Object.assign(all.results[0], { file: null, parts: ['Robot/scene.bin'] }) }],
    ['parts beside a file in no folder', (all) => { all.results[0].parts = ['Other.png'] }],
    ['parts whose names differ only in case', (all) => { Object.assign(all.results[0], { file: 'Robot/scene.gltf', parts: ['Robot/skin.png', 'Robot/SKIN.png'] }) }],
  ]
  for (const [why, change] of wrong) await check(why, await data(change))
  expect(await core.snapshot()).toEqual(before)
  // The file as it was is still fine.
  await importFrom(core, path)
})

it('knows after an import what a saved frame or view is from', async () => {
  const { core } = await anotherMac({ pictures: testPictures().pictures })
  const film = await newProject(core)
  const video = await film.act('add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('rain.mp4') })
  await film.act('save_frame', { resultId: video.id, moment: 2 })
  const dragon = await film.act('add_file', { nodeId: await film.add('3d', 'Dragon'), path: await pictureFile('dragon.glb', GLB) })
  await film.act('save_view', { resultId: dragon.id, view: { turn: 90 } })
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const imported = async (file: string) => {
    const id = await importFrom(core, file)
    return boardOf((await core.snapshot()).rows, id).results
  }
  const [take, frame, model, side] = await imported(path)
  expect(take!.id).not.toBe(video.id)
  expect([take!.cameFrom, frame!.cameFrom]).toEqual([null, { resultId: take!.id, moment: 2 }])
  expect(side!.cameFrom).toEqual({ resultId: model!.id, view: { ...FIRST_VIEW, turn: 90 } })

  // Nothing is made up for a video that is not in the file.
  expect((await imported(await rebuilt(path, (all) => { all.results[1].cameFrom.resultId = 'x' })))[1]!.cameFrom).toBeNull()
  for (const cameFrom of [{ resultId: 5 }, { resultId: 'x', moment: -1 }, { resultId: 'x', view: { turn: 90 } }, { resultId: 'x', path: '/etc/hosts' }, 'x']) {
    const wrong = await rebuilt(path, (all) => { all.results[1].cameFrom = cameFrom })
    expect(await refused(core, 'import_project', { path: wrong })).toMatch(/is damaged or is not a HiggsFlow Project file/)
  }
})

it('still opens a file of version 1, in which everything generated was practice', async () => {
  const { core } = await anotherMac()
  const madeFrom = '["gpt_image_2_5",{"prompt":"red coat"}]'
  const made = {
    nodeId: 'n', kind: 'image', status: 'kept', name: 'Anna', seed: 7, prompt: 'red coat', modelId: 'gpt_image_2_5', modelName: 'GPT Image 2.5',
    settings: { prompt: 'red coat' }, credits: 2, madeFrom, createdAt: 1_798_000_000_000,
  }
  const file = await archiveOf([{ name: 'media/Anna.png', content: PNG }, { name: 'project.json', content: Buffer.from(JSON.stringify({
    format: 'higgsflow-project', version: 1, name: 'Old film',
    nodes: [{ id: 'n', kind: 'image', name: 'Anna', text: 'red coat', modelId: 'gpt_image_2_5', settings: {}, variants: 1, x: 0, y: 0 }],
    links: [], attachedAssets: [],
    runs: [{
      id: 'r', nodeId: 'n', state: 'running', kind: 'image', name: 'Anna', prompt: 'red coat', modelId: 'gpt_image_2_5', modelName: 'GPT Image 2.5',
      settings: { prompt: 'red coat' }, credits: 2, madeFrom, count: 2, startedAt: 1_798_000_000_000,
    }],
    results: [
      { id: 'made', runId: 'r', origin: 'generated', file: 'Anna.png', ...made },
      { id: 'copy', runId: null, origin: 'file', file: 'Anna.png', ...made, credits: 0 },
      { id: 'own', runId: null, origin: 'file', file: null, ...made, prompt: '', modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null },
    ],
  })) }])
  const { runs, jobs, results, files } = await contentOf(core, await importFrom(core, file))
  expect(runs).toMatchObject([{ state: 'interrupted', count: 2, practice: true }])
  expect(jobs).toEqual([])
  expect(results.map(({ practice, jobId, parts }) => [practice, jobId, parts])).toEqual([[true, null, []], [true, null, []], [false, null, []]])
  expect(files[0]).toEqual(['Anna.png', PNG.toString('latin1')])
})

it('still opens files of versions 2 to 7, from before Results could have several files or be made out of others, Nodes a voice and Runs a Result or an Action', async () => {
  const { core, film, path } = await exportedFilm()
  // Importing ends what was still running.
  const now = { ...await contentOf(core, film.id), runs: [], jobs: [] }
  const { core: other } = await anotherMac()
  for (const version of [2, 3, 4, 5, 6, 7]) {
    const old = await rebuilt(path, (all) => {
      all.version = version
      for (const run of all.runs) {
        delete run.action
        if (version < 7) delete run.resultId
      }
      for (const result of all.results) {
        if (version < 6) delete result.cameFrom
        if (version < 4) delete result.parts
      }
      if (version < 5) for (const node of all.nodes) delete node.voice
    })
    expect({ ...await contentOf(other, await importFrom(other, old)), runs: [], jobs: [] }, `${version}`).toEqual(now)
  }
})

it('knows of the Runs in a file of version 7 which Action started them, by the Model', async () => {
  const { path } = await exportedFilm()
  const { core } = await anotherMac()
  const works = [['topaz_video', 'upscale_result'], ['image_background_remover', 'remove_background'], ['video_background_remover', 'remove_background']]
  const file = await rebuilt(path, (all) => {
    const [run] = all.runs
    all.version = 7
    const [result] = all.results
    all.runs.push(...works.map(([modelId]) => ({ ...run, id: modelId, modelId, resultId: result.id })))
    for (const each of all.runs) delete each.action
    all.results.push(...works.map(([modelId]) => ({ ...result, file: null, id: modelId, modelId, cameFrom: { resultId: result.id } })))
  })
  const { runs, results } = await contentOf(core, await importFrom(core, file))
  const actions = works.map(([, action]) => action)
  expect(runs.slice(-4).map(({ action }) => action)).toEqual(['generate', ...actions])
  expect(results.slice(-3).map(({ cameFrom }) => cameFrom?.action)).toEqual(actions)
})

it('refuses texts that grow too long along the Links, and more Models than there are', async () => {
  const { core } = await anotherMac()
  const film = await newProject(core)
  await film.add('text', 'Style', 'soft light')
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  // Each layer has the text of the one before twice. The last one would have more characters than there are atoms.
  const layered = await rebuilt(path, (all) => {
    for (let layer = 0; layer < 300; layer++) {
      all.nodes.push({ ...all.nodes[0], id: `n${layer}` })
      for (const side of [1, 2]) all.links.push({ id: `${layer}.${side}`, from: layer ? `n${layer - 1}` : all.nodes[0].id, to: `m${layer}.${side}`, port: 'text' })
      for (const side of [1, 2]) {
        all.nodes.push({ ...all.nodes[0], id: `m${layer}.${side}` })
        all.links.push({ id: `${layer}.${side} down`, from: `m${layer}.${side}`, to: `n${layer}`, port: 'text' })
      }
    }
  })
  const before = await core.snapshot()
  expect(await refused(core, 'import_project', { path: layered })).toBe(
    'The texts passed down in "Bad.higgsflow" add up to more than 250,000 characters for one Node. Nothing was imported.',
  )
  const models = (count: number) => rebuilt(path, (all) => {
    for (let index = 0; index < count; index++) all.nodes.push({ ...all.nodes[0], kind: 'image', id: `n${index}`, modelId: `model_${index}` })
  })
  expect(await refused(core, 'import_project', { path: await models(301) })).toBe('"Bad.higgsflow" uses more than 300 different Models. Nothing was imported.')
  expect(await core.snapshot()).toEqual(before)
  await importFrom(core, await models(300))
})

it('reads the descriptions of a few Models at a time, and first those that somebody waits for', async () => {
  const { core } = await anotherMac()
  const film = await newProject(core)
  await film.add('image', 'Anna', '', 'z_image')
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const file = await rebuilt(path, (all) => {
    for (let index = 0; index < 9; index++) all.nodes.push({ ...all.nodes[0], id: `n${index}`, modelId: `new_${index}` })
  })
  let isSlow = false
  const asked: string[] = []
  const answers: (() => void)[] = []
  const describe = (id: string) => ({ id, name: id, kind: 'image' as const, params: [], rules: [] })
  const { core: other } = await anotherMac({ models: {
    list: async () => [describe('z_image'), describe('wanted')],
    async get(id: string) {
      if (isSlow) await new Promise<void>((resolve) => { asked.push(id); answers.push(resolve) })
      return describe(id)
    },
  } })
  await other.refreshModels()
  const mine = await newProject(other, 'Mine')
  const node = await mine.add('image', 'Max', '', 'z_image')

  isSlow = true
  await importFrom(other, file)
  await expect.poll(() => asked.length).toBe(4)
  const chosen = mine.act('choose_model', { id: node, modelId: 'wanted', groupId: 'anime' })
  await mine.act('move_nodes', { nodes: [{ id: node, x: 1, y: 1 }] })
  expect(asked).toHaveLength(4)
  answers.shift()!()
  await expect.poll(() => asked).toHaveLength(5)
  expect(asked[4]).toBe('wanted')
  for (let answered = 1; answered < 10; answered++) {
    await expect.poll(() => answers.length).toBeGreaterThan(0)
    expect(answers.length).toBeLessThanOrEqual(4)
    answers.shift()!()
  }
  await chosen
  await expect.poll(async () => (await other.snapshot()).rows.models.filter(({ id }) => id.startsWith('new_')).length).toBe(9)
})

it('needs enough space, and leaves nothing behind when writing fails', async () => {
  const { path } = await exportedFilm()
  let freeSpace = 64 * 1024 * 1024 + 10
  const { core, files } = await anotherMac({ freeSpace: async () => freeSpace })
  const target = join(await emptyFolder(), 'Film.higgsflow')
  const NO_SPACE = 'There is not enough space on the disk. Free 1 MB and try again.'
  expect(await refused(core, 'import_project', { path })).toBe(NO_SPACE)
  expect(await refused(core, 'export_project', { id: 'example', path: target })).toBe(NO_SPACE)
  freeSpace = 1e12
  await mkdir(files, { recursive: true })
  await chmod(files, 0o500)
  await chmod(join(target, '..'), 0o500)
  try {
    expect(await refused(core, 'import_project', { path })).toMatch(/^The file could not be saved in the HiggsFlow folder\./)
    expect(await refused(core, 'export_project', { id: 'example', path: target })).toBe(
      'The Project could not be saved as "Film.higgsflow". Check that the folder can be written to, and try again.',
    )
  } finally {
    await chmod(files, 0o700)
    await chmod(join(target, '..'), 0o700)
  }
  expect((await core.snapshot()).rows.projects).toHaveLength(1)
  expect(await readdir(join(target, '..'))).toEqual([])
  await importFrom(core, path)
})

it('says why a Project is not exported, and never replaces a file unasked', async () => {
  const { core, files } = await anotherMac()
  const film = await newProject(core)
  const picture = await film.picture(await film.add('image', 'Anna'), 'a.png')
  const folder = await emptyFolder()
  const path = join(folder, 'Film.higgsflow')
  expect(await refused(core, 'export_project', { id: 'gone', path })).toBe('This Project no longer exists.')
  expect(await refused(core, 'export_project', { id: film.id, path: 'Film.higgsflow' })).toMatch(/full path/)
  expect(await refused(core, 'export_project', { id: film.id, path: join(folder, '.zshrc') })).toBe('The name of the file has to end with ".higgsflow".')
  expect(await core.runTogether(USER, [
    { action: 'rename_project', input: { id: film.id, name: 'x' } }, { action: 'export_project', input: { id: film.id, path } },
  ])).toMatchObject({ ok: false, reason: '"export_project" cannot be sent together with other Actions.' })
  await writeFile(path, 'mine')
  expect(await refused(core, 'export_project', { id: film.id, path })).toBe('"Film.higgsflow" already exists. Choose another name.')
  expect(await readFile(path, 'utf8')).toBe('mine')
  await film.act('export_project', { id: film.id, path, replace: true })
  expect(await readdir(folder)).toEqual(['Film.higgsflow'])

  // A link in the Project's folder must not bring a file of the user's into the export.
  const file = join(files, 'Film', 'Anna.png')
  await rm(file)
  await symlink(await pictureFile('secret.png'), file)
  await film.act('export_project', { id: film.id, path, replace: true })
  expect((await readFile(path)).includes('secret')).toBe(false)
  const id = await importFrom(core, path)
  expect(await core.missingFiles(id)).toHaveLength(1)
  expect(await core.missingFiles(film.id)).toMatchObject([{ resultId: picture }])
})

const SIZE = 512 * 1024 ** 2
it('takes a large video without holding it in memory, lets others go on, and stops when the app quits', async () => {
  const folder = await emptyFolder()
  /** An export writes only once it knows how much room there is beside its file. */
  const room = Promise.withResolvers<number>()
  const { core, files, openAgain } = await anotherMac({ freeSpace: async (path: string) => (path === folder ? room.promise : 1e12) })
  const film = await newProject(core)
  await film.picture(await film.add('image', 'Anna'), 'a.png')
  const large = await open(join(files, 'Film', 'Anna.png'), 'r+')
  await large.truncate(SIZE) // takes no space on the disk
  await large.close()
  const path = join(folder, 'Film.higgsflow')
  const before = process.memoryUsage().rss
  let most = 0
  const watch = setInterval(() => { most = Math.max(most, process.memoryUsage().rss) }, 20)
  const exported = film.act('export_project', { id: film.id, path })
  // Another Action does not wait for it.
  let done = false
  void exported.then(() => { done = true })
  await film.act('rename_project', { id: film.id, name: 'Rain' })
  expect(done).toBe(false)
  room.resolve(1e12)
  // Whoever wants to end the app without breaking it off waits for this.
  const left = core.idle().then(() => readdir(folder))
  await exported
  expect(await left).toEqual(['Film.higgsflow'])
  const imported = importFrom(core, path)
  const there = core.idle().then(() => core.snapshot())
  await imported
  expect((await there).rows.projects).toHaveLength(3)
  clearInterval(watch)
  expect(most - before).toBeLessThan(SIZE / 2)

  const [exporting, importing] = [
    core.run(USER, 'export_project', { id: film.id, path: join(folder, 'Second.higgsflow') }), core.run(USER, 'import_project', { path }),
  ]
  // Both are in the middle of it.
  await expect.poll(async () => [(await readdir(folder)).length, (await readdir(join(files, '.unfinished'))).length], { interval: 1 }).toEqual([2, 1])
  await core.close()
  expect([(await exporting).ok, (await importing).ok]).toEqual([false, false])
  expect(await readdir(folder)).toEqual(['Film.higgsflow'])
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  expect((await (await openAgain()).snapshot()).rows.projects).toHaveLength(3)
}, 120_000)
