import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { openInBlender } from '../../src/main/blender'
import { findPrograms, onlyIn } from '../../src/main/programs'
import { FORMATS_OF_BLENDER } from '../../src/shared/media'
import { emptyFolder } from '../core/helper'
import { blenderStandIn } from '../standIn/blenderApp'

const SCRIPT = resolve('src/main/importIntoBlender.py')

/** A Mac with a stand-in for Blender, and a folder with files to open in it. */
async function newMac() {
  const root = await emptyFolder()
  const blender = await blenderStandIn(join(root, 'programs'))
  const programs = findPrograms(join(root, 'programs.json'), onlyIn(join(root, 'programs')))
  const open = (file: string) => openInBlender(file, programs, SCRIPT)
  /** Opens a file of this name and content, and gives what the stand-in did with it. */
  async function opened(name: string, content = 'a model') {
    const file = join(root, 'files', name)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
    const before = (await blender.starts()).length
    const problem = await open(file)
    expect(await readFile(file, 'utf8')).toBe(content)
    const [start, ...others] = (await blender.starts()).slice(before)
    expect(others).toEqual([])
    return { file, problem, start: start! }
  }
  return { root, blender, open, opened }
}

it('imports the file into an empty scene', async () => {
  const { opened } = await newMac()
  const { file, problem, start } = await opened('Robot.glb')
  expect(problem).toBeNull()
  expect(start).toMatchObject({ imported: { with: 'import_scene.gltf', file, beside: [] }, objects: ['Model'], exit: 0 })
  // Everything after "--" is left to the script.
  expect(start.args).toEqual(['--python-exit-code', '1', '--python', SCRIPT, '--', file])
})

it('uses the importer that each version of Blender has and calls finished', async () => {
  const { blender, opened } = await newMac()
  const used = async () => {
    const starts = []
    for (const format of FORMATS_OF_BLENDER) starts.push((await opened(`Robot.${format}`)).start)
    return Object.fromEntries(starts.map(({ imported, error }, index) => [FORMATS_OF_BLENDER[index], imported?.with ?? error]))
  }
  const gltf = { glb: 'import_scene.gltf', gltf: 'import_scene.gltf' }
  const usd = { usd: 'wm.usd_import', usda: 'wm.usd_import', usdc: 'wm.usd_import', usdz: 'wm.usd_import' }
  const always = { ...gltf, ...usd, obj: 'wm.obj_import' }
  await blender.is({ version: [3, 6, 23] })
  expect(await used()).toEqual({ ...always, stl: 'import_mesh.stl', ply: 'import_mesh.ply', fbx: 'import_scene.fbx' })
  await blender.is({ version: [4, 0, 2] })
  expect(await used()).toEqual({ ...always, stl: 'import_mesh.stl', ply: 'wm.ply_import', fbx: 'import_scene.fbx' })
  await blender.is({ version: [4, 5, 0] })
  expect(await used()).toEqual({ ...always, stl: 'wm.stl_import', ply: 'wm.ply_import', fbx: 'import_scene.fbx' })
  await blender.is({ version: [5, 2, 3] })
  expect(await used()).toEqual({ ...always, stl: 'wm.stl_import', ply: 'wm.ply_import', fbx: 'wm.fbx_import' })
})

it('hands over any name as it is', async () => {
  const { opened } = await newMac()
  const names = [
    'My robot.glb', `"Robot's".glb`, 'two\nlines.glb', '--python.glb', '-b/--/Robot.glb', `"); import os; os.remove("x.glb`, '$(touch hacked) `touch hacked`;.glb',
    '%s {0} \\n.glb', 'Робот 🤖 Zoë.glb', 'ROBOT.GLB',
  ]
  for (const name of names) {
    const { file, start } = await opened(name)
    expect(start.imported?.file).toBe(file)
    expect(start.args.slice(4)).toEqual(['--', file])
  }
})

it('says so when Blender cannot import the file, and does not leave an empty Blender open', async () => {
  const { blender, opened } = await newMac()
  const sentence = (name: string) => `Blender could not import “${name}”. The file may be damaged, or Blender is older than version 3.6.`
  // One importer says what is wrong, and the other one only brings nothing.
  for (const name of ['Robot.glb', 'Robot.stl']) {
    const { problem, start } = await opened(name, 'broken')
    expect(problem).toBe(sentence(name))
    expect(start.exit).toBe(1)
  }
  await blender.is({ version: [3, 1, 0] })
  expect((await opened('Old.stl')).problem).toBe(sentence('Old.stl'))
})

it('says so when Blender is not there or cannot be started', async () => {
  const { blender, open } = await newMac()
  await blender.remove()
  await expect(open('/Robot.glb')).resolves.toBe('Blender was not found on this Mac.')
  await mkdir(dirname(blender.file), { recursive: true })
  await writeFile(blender.file, '#!/no/such/program\n', { mode: 0o755 })
  await expect(open('/Robot.glb')).resolves.toBe('Blender could not be started. Install it again, or choose another one under "Installed programs" in the command menu (⌘K).')
})

it('leaves the pictures of the model alone too, and does not lose the model with the first undo', async () => {
  const { opened } = await newMac()
  // Blender saves a picture that was painted on where it came from, unless it has it inside. One of them is not there at all.
  expect((await opened('Robot.obj')).start).toMatchObject({ images: [['/wood.png', true], ['/gone.png', false]], exit: 0 })
  // What is inside already has no file to be read from again.
  expect((await opened('Robot.glb')).start).toMatchObject({
    images: [['/inside.png', true]], undo: { message: 'Open in Blender', objects: ['Model'] }, exit: 0,
  })
})
