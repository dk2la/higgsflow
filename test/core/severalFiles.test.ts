import { readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import type { CoreOptions } from '../../src/core'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, openTestCore, pictureFile, testGenerator, USER } from './helper'
import { redo, undo } from './undoing'

/** A model as a Model of Higgsfield could deliver it. Its files refer to each other by these names. */
const ROBOT = { 'scene.gltf': 'the shape', 'scene.bin': 'the points', 'textures/Wood Base.PNG': 'the colours' }
const madeOf = (files: Record<string, string>) => Object.entries(files).map(([name, text]) => ({ name, src: `data:,${text}` }))

/** A core whose generator delivers Results of several files, with an empty Project and a 3D Node in it. */
async function robotFactory(options: CoreOptions = {}) {
  const fake = testGenerator()
  const data = await newDataFolder()
  const files = join(data, 'files')
  const open = (more: CoreOptions = {}) => openTestCore(data, { generator: fake.generator, ...options, ...more })
  const core = await open()
  const film = await newProject(core)
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  return {
    core, files, open, film, robot,
    /** Generates one Result of these files. Returns its row. */
    async deliver(content: Record<string, string> = ROBOT) {
      const before = (await film.board()).results.length
      await film.generate(robot)
      await fake.finish((await film.node(robot)).name, madeOf(content))
      await expect.poll(async () => (await core.snapshot()).rows.runs.at(-1)!.state).toBe('done')
      const { results } = await film.board()
      expect(results).toHaveLength(before + 1)
      return results.at(-1)!
    },
  }
}

/** Everything in a folder, as names from there and texts. */
async function contentOf(folder: string): Promise<Record<string, string>> {
  const found = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  const paths = found.map((entry) => join(entry.parentPath, entry.name)).toSorted()
  return Object.fromEntries(await Promise.all(paths.map(async (path) => [relative(folder, path), await readFile(path, 'utf8')])))
}

it('keeps files that belong together under their own names in one folder, named after the Node', async () => {
  const { core, files, open, film, robot, deliver } = await robotFactory()
  const folder = join(files, 'Film')
  const { id } = await deliver()
  await deliver({ 'model.obj': 'another shape', 'model.mtl': 'another colour' })
  await film.picture(await film.add('image', 'Robot'), 'a.png')
  await film.act('rename_node', { id: robot, name: 'Robot.app' }) // Finder would take such a folder for a program
  await deliver()
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  await core.close()

  const again = await open()
  expect((await film.board(again)).results).toMatchObject([
    { file: 'Robot/scene.gltf', parts: ['Robot/scene.bin', 'Robot/textures/Wood Base.PNG'], kind: '3d', status: 'new' },
    { file: 'Robot 2/model.obj', parts: ['Robot 2/model.mtl'] },
    { file: 'Robot.png', parts: [] },
    { file: 'Robot app/scene.gltf' },
  ])
  expect((await readdir(folder)).toSorted()).toEqual(['Robot', 'Robot 2', 'Robot app', 'Robot.png'])
  expect(await contentOf(join(folder, 'Robot'))).toEqual(ROBOT)
  expect(await again.fileOf(id)).toMatch(/\/Film\/Robot\/scene\.gltf$/)
})

it('keeps every file, also one whose name leads elsewhere or is that of a program', async () => {
  const { files, film, deliver } = await robotFactory()
  const { file, parts } = await deliver({
    './source/robot.fbx': '0', 'source/robot.fbm/Skin.JPEG': '1', '../../../out.png': '2', '/etc/hosts.png': '3', 'textures\\wood.png': '4',
    '.hidden/.skin.png': '5', 'Run.app/run.png': '6', 'run.command': '7', 'README': '8', 'a.png': '9', 'A.PNG': '10', '..': '11', 'C:/x//y.png': '12',
  })
  const content = {
    'source/robot.fbx': '0', 'source/robot.fbm/Skin.JPEG': '1', 'out.png': '2', 'etc/hosts.png': '3', 'textures/wood.png': '4',
    'hidden/skin.png': '5', 'Run app/run.png': '6', 'run.command.bin': '7', 'README.bin': '8', 'a.png': '9', 'A 2.PNG': '10', 'File.bin': '11', 'C/x/y.png': '12',
  }
  expect([file, ...parts]).toEqual(Object.keys(content).map((name) => `Robot/${name}`))
  expect(await contentOf(join(files, 'Film', 'Robot'))).toEqual(content)
  expect(await readdir(join(files, 'Film'))).toEqual(['Robot'])
  // It can be exported and read again.
  await film.act('export_project', { id: film.id, path: join(await emptyFolder(), 'Film.higgsflow') })
})

it('saves a single file like any other, also when it comes as a list', async () => {
  const { files, deliver } = await robotFactory()
  expect(await deliver({ 'output/model.GLB': 'the shape' })).toMatchObject({ file: 'Robot.glb', parts: [] })
  expect(await contentOf(join(files, 'Film'))).toEqual({ 'Robot.glb': 'the shape' })
})

it('gives each file by the name the others call it, and no other file', async () => {
  const { core, files, film, deliver } = await robotFactory()
  const { id } = await deliver()
  const inFolder = async (name: string) => { const path = await core.fileOf(id, name); return path && relative(await realpath(join(files, 'Film')), path) }
  for (const name of Object.keys(ROBOT)) expect(await inFolder(name)).toBe(`Robot/${name}`)
  // As the disk of a Mac does.
  expect(await inFolder('Textures/wood base.png')).toBe('Robot/textures/Wood Base.PNG')
  await writeFile(join(files, 'Film', 'Robot', 'notes.txt'), 'mine')
  const picture = await film.picture(await film.add('image', 'Anna'), 'a.png')
  for (const name of ['', 'notes.txt', 'textures', 'Robot/scene.bin', '../Anna.png', '../Robot/scene.bin', join(files, 'Film', 'Anna.png')]) {
    expect(await core.fileOf(id, name), name).toBeNull()
  }
  expect(await core.fileOf(picture, 'Anna.png')).toBe(await core.fileOf(picture))
  // Nor what takes the place of one.
  await rm(join(files, 'Film', 'Robot', 'scene.bin'))
  await symlink(await pictureFile('secret.png'), join(files, 'Film', 'Robot', 'scene.bin'))
  expect(await core.fileOf(id, 'scene.bin')).toBeNull()
})

it('says which of its files are missing, also when a Node needs them, until they are back', async () => {
  const rig = { id: 'rig', name: 'Rig', kind: '3d' as const, params: [{ name: 'model_url', type: 'string', default: null, required: true }], rules: [] }
  const { core, files, film, robot, deliver } = await robotFactory({ models: { list: async () => [rig], get: async () => rig } })
  const { id } = await deliver()
  const copy = (await film.act('put_result_on_board', { id, x: 0, y: 0 }) as unknown as { resultId: string }).resultId
  expect(await core.missingFiles(film.id)).toEqual([])
  const at = (name: string) => join(files, 'Film', 'Robot', name)
  await rename(at('textures'), at('elsewhere'))
  const texture = ['Robot/textures/Wood Base.PNG']
  expect(await core.missingFiles(film.id)).toEqual([{ resultId: id, files: texture }, { resultId: copy, files: texture }])
  expect(await core.fileOf(id)).not.toBeNull()
  await rm(at('scene.gltf'))
  expect(await core.missingFiles(film.id)).toMatchObject([{ files: ['Robot/scene.gltf', ...texture] }, {}])
  await core.refreshModels()
  const rigged = await film.add('3d', 'Rigged', '', 'rig')
  await film.act('keep_result', { id })
  await film.act('link', { from: robot, to: rigged })
  const missing = (file: string) => `The file "${file}" is missing from the folder of this Project. Put it back, or use another Asset.`
  expect(await core.run(USER, 'generate', { id: rigged, credits: ENOUGH })).toMatchObject({ ok: false, reasons: [missing('Robot/scene.gltf'), missing(texture[0]!)] })

  await rename(at('elsewhere'), at('textures'))
  await writeFile(at('scene.gltf'), 'the shape')
  expect(await core.missingFiles(film.id)).toEqual([])
  await film.generate(rigged)
})

it('exports and imports all files of a Result, and says after it too which part was missing', async () => {
  const { core, files, film, deliver } = await robotFactory()
  const { id } = await deliver()
  await deliver({ 'model.obj': 'another shape', 'model.mtl': 'another colour' })
  await film.act('put_result_on_board', { id, x: 0, y: 0 })
  await rm(join(files, 'Film', 'Robot 2', 'model.mtl'))
  await writeFile(join(files, 'Film', 'Robot', 'notes.txt'), 'mine')
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })

  const data = await newDataFolder()
  const other = await openTestCore(data)
  const { id: imported } = await accepted<{ id: string }>(other, 'import_project', { path })
  const { results, runs } = (await other.snapshot()).rows
  const own = results.filter(({ projectId }) => projectId === imported)
  const rows = (await film.board()).results
  expect(own.map(({ file, parts }) => ({ file, parts }))).toEqual(rows.map(({ file, parts }) => ({ file, parts })))
  expect(runs).toHaveLength(2)
  expect(await contentOf((await other.folderOf(imported))!)).toEqual({
    'Robot/scene.gltf': 'the shape', 'Robot/scene.bin': 'the points', 'Robot/textures/Wood Base.PNG': 'the colours', 'Robot 2/model.obj': 'another shape',
  })
  expect(await other.missingFiles(imported)).toEqual([{ resultId: own[1]!.id, files: ['Robot 2/model.mtl'] }])
  expect(await other.fileOf(own[2]!.id, 'textures/Wood Base.PNG')).not.toBeNull()
  expect(await core.missingFiles(film.id)).toHaveLength(1)
})

it('takes the files of a Result along when its Project is deleted, and brings them back', async () => {
  const trash = await emptyFolder()
  const { core, files, film, deliver } = await robotFactory({ moveToTrash: (path) => rename(path, join(trash, 'Film')) })
  await deliver()
  await film.act('trash_result', { id: (await deliver()).id })
  await film.act('delete_project', { id: film.id })
  expect(await readdir(files)).not.toContain('Film')
  expect(await contentOf(join(trash, 'Film', 'Robot'))).toEqual(ROBOT)
  const { id } = await accepted<{ id: string }>(core, 'import_project', { path: join(trash, 'Film', 'Film.higgsflow') })
  const folder = (await core.folderOf(id))!
  for (const name of ['Robot', 'Robot 2']) expect(await contentOf(join(folder, name))).toEqual(ROBOT)
  expect(await core.missingFiles(id)).toEqual([])
})

it('keeps the files together through undo, redo and copies, and gives their folder to nobody else', async () => {
  const { core, files, film, deliver } = await robotFactory()
  const { id, file, parts } = await deliver()
  await film.act('put_result_on_board', { id, x: 0, y: 0 })
  const both = (await film.board()).results
  expect(both[1]).toMatchObject({ file, parts })
  await undo(core, film.id)
  await redo(core, film.id)
  expect((await film.board()).results).toEqual(both)
  await rm(join(files, 'Film', 'Robot'), { recursive: true })
  expect(await deliver()).toMatchObject({ file: 'Robot 2/scene.gltf' })
  expect(await core.missingFiles(film.id)).toMatchObject([{ files: [file, ...parts] }, { files: [file, ...parts] }])
})
