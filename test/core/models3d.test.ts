import { cp, readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CoreOptions, NamedFile } from '../../src/core'
import { cubeGlb, CUBE_IN_FILES, onePixel, SQUARE_IN_FILES } from '../media/models3d'
import { zipOf } from '../media/zip'
import { lackingOf } from '../../src/shared/runs'
import { emptyFolder, newDataFolder, newProject, openTestCore, testGenerator } from './helper'

/** How a 3D model that Higgsfield generated gets from the web into the Project: often as several files, which only count together. */

// The pauses between two tries grow up to minutes. Here none is longer than a moment.
vi.mock('node:timers/promises', async (original) => {
  const timers = await original<typeof import('node:timers/promises')>()
  return { ...timers, setTimeout: (ms: number, ...rest: []) => timers.setTimeout(Math.min(ms, 5), ...rest) }
})
beforeEach(() => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => logged.mockRestore()
})

type Content = Buffer | string
/** A web on which these files are, by the ends of their addresses. A test may change what is there. */
function webWith(files: Record<string, Content | ((signal: AbortSignal) => Response)>) {
  const asked: string[] = []
  const fetch: CoreOptions['fetch'] = async (address, { signal }) => {
    const name = decodeURIComponent(new URL(address).pathname.slice(1))
    asked.push(name)
    const there = files[name]
    if (typeof there === 'function') return there(signal!)
    return there === undefined ? new Response(null, { status: 404 }) : new Response(new Uint8Array(Buffer.from(there)))
  }
  return { files, asked, fetch }
}
const at = (name: string, key = ''): NamedFile => ({ name, src: `https://example.com/${encodeURI(name)}${key && `?key=${key}`}` })

/** A Node whose 3D model is on this web. */
async function robotOn(web: ReturnType<typeof webWith>, options: CoreOptions = {}) {
  const fake = testGenerator()
  const data = await newDataFolder()
  const open = (folder = data) => openTestCore(folder, { generator: fake.generator, fetch: web.fetch, ...options })
  const core = await open()
  const film = await newProject(core)
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  const files = options.filesFolder ?? join(data, 'files')
  return {
    fake, core, film, robot, data, open, files, job: async () => (await core.snapshot()).rows.jobs[0]!,
    /** Generates one model, which Higgsfield says is there. */
    async make(...made: NamedFile[]) {
      await film.generate(robot)
      await fake.finish('Robot', made)
    },
    arrived: async () => {
      await expect.poll(() => film.results()).toEqual(['Robot: new'])
      return (await film.board()).results[0]!
    },
  }
}

async function contentOf(folder: string): Promise<Record<string, Buffer>> {
  const found = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  return Object.fromEntries(await Promise.all(found.map(async ({ parentPath, name }) => [relative(folder, join(parentPath, name)), await readFile(join(parentPath, name))])))
}
const buffers = (files: Record<string, Content>) => Object.fromEntries(Object.entries(files).map(([name, content]) => [name, Buffer.from(content)]))
const PIXEL = onePixel([0, 0, 255])
const FBX = 'Kaydara FBX Binary  \0'

it('shows the file the window shows best, whichever comes first, and keeps all others with it', async () => {
  const model = { 'preview.png': PIXEL, 'robot.fbx': FBX, 'robot.stl': 'solid robot\nendsolid robot\n', 'robot.obj': 'v 0 0 0\n', 'robot.glb': cubeGlb(), 'notes.json': '{"nodes":[]}' }
  const web = webWith(model)
  const { core, film, files, make, arrived } = await robotOn(web)
  await make(...Object.keys(model).map((name) => at(name)))
  const { id, file, parts, practice } = await arrived()
  expect(practice).toBe(false)
  expect([file, ...parts]).toEqual(['robot.glb', 'preview.png', 'robot.fbx', 'robot.stl', 'robot.obj', 'notes.json'].map((name) => `Robot/${name}`))
  expect(await contentOf(join(files, 'Film', 'Robot'))).toEqual(buffers(model))
  expect(await core.missingFiles(film.id)).toEqual([])
  expect(await core.fileOf(id)).toMatch(/\/Robot\/robot\.glb$/)
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  // Whoever has an address could open the file.
  expect(JSON.stringify([await core.snapshot(), await core.activity()])).not.toContain('example.com')
})

it('does not show a compressed one, which the window cannot read, if there is another', async () => {
  const web = webWith({ 'small.glb': cubeGlb({ needs: ['KHR_draco_mesh_compression'] }), ...SQUARE_IN_FILES, 'only.fbx': FBX })
  const { make, arrived } = await robotOn(web)
  await make(at('small.glb'), at('only.fbx'), at('square.obj'), at('square.mtl'))
  expect(await arrived()).toMatchObject({ file: 'Robot/square.obj', parts: ['Robot/small.glb', 'Robot/only.fbx', 'Robot/square.mtl'] })
})

it('goes by what is in a file when its name does not say it', async () => {
  const web = webWith({ '7f3a': cubeGlb(), 'texture_0': PIXEL, 'output.bin': 'ply\nformat ascii 1.0\n' })
  const { files, make, arrived } = await robotOn(web)
  await make(at('texture_0'), at('output.bin'), at('7f3a'))
  expect(await arrived()).toMatchObject({ file: 'Robot/7f3a.glb', parts: ['Robot/texture_0.png', 'Robot/output.ply'] })
  expect(await readdir(join(files, 'Film'))).toEqual(['Robot'])
})

it('names a model of one file after its Node, whatever format it has', async () => {
  const web = webWith({ 'a1b2.glb': cubeGlb(), 'c3.usdc': 'PXR-USDC\0' })
  const { files, film, fake, robot, make, arrived } = await robotOn(web)
  await make(at('a1b2.glb'))
  expect(await arrived()).toMatchObject({ file: 'Robot.glb', parts: [] })
  await film.generate(robot)
  await fake.finish('Robot', [at('c3.usdc')])
  await expect.poll(() => film.results()).toHaveLength(2)
  expect((await film.board()).results[1]).toMatchObject({ file: 'Robot.usdc', parts: [] })
  expect((await readdir(join(files, 'Film'))).toSorted()).toEqual(['Robot.glb', 'Robot.usdc'])
})

it('is there only when all files are, and fetches only the one again that failed', async () => {
  let fails = 3
  const web = webWith({ 'robot.obj': SQUARE_IN_FILES['square.obj'], 'robot.mtl': 'newmtl Paint\n' })
  web.files['wood.png'] = () => (fails-- > 0 ? new Response(null, { status: 503 }) : new Response(new Uint8Array(PIXEL)))
  const { fake, film, files, robot, job, arrived } = await robotOn(web)
  await film.generate(robot)
  for (let tries = 1; tries <= 3; tries++) {
    // The addresses are signed anew each time.
    await fake.finish('Robot', ['robot.obj', 'wood.png', 'robot.mtl'].map((name) => at(name, `signed-${tries}`)))
    await expect.poll(() => fake.followed).toHaveLength(tries + 1)
    await expect.poll(async () => (await job()).reason).toBe('The file could not be fetched from Higgsfield.')
    expect(await film.results()).toEqual([])
    expect(await readdir(join(files, 'Film')).catch(() => [])).toEqual([])
  }
  await fake.finish('Robot', ['robot.obj', 'wood.png', 'robot.mtl'].map((name) => at(name, 'signed-4')))
  expect(await arrived()).toMatchObject({ file: 'Robot/robot.obj', parts: ['Robot/wood.png', 'Robot/robot.mtl'] })
  expect(web.asked.filter((name) => name === 'robot.obj')).toHaveLength(1)
  expect(web.asked.filter((name) => name === 'wood.png')).toHaveLength(4)
  expect(fake.sent).toHaveLength(1)
  expect(await job()).toMatchObject({ state: 'arrived', reason: null })
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
})

it('tells two files apart whose addresses differ only in what is asked for', async () => {
  const web = webWith({})
  const fetch: CoreOptions['fetch'] = async (address) => new Response(new URL(address).searchParams.get('part') === 'shape' ? new Uint8Array(cubeGlb()) : new Uint8Array(PIXEL))
  const { files, make, arrived } = await robotOn({ ...web, fetch })
  await make({ name: 'model', src: 'https://example.com/get?part=shape' }, { name: 'skin', src: 'https://example.com/get?part=skin' })
  expect(await arrived()).toMatchObject({ file: 'Robot/model.glb', parts: ['Robot/skin.png'] })
  expect(await readFile(join(files, 'Film', 'Robot', 'skin.png'))).toEqual(PIXEL)
})

it('takes a model out of the archive it comes in, with the folders its files name each other by', async () => {
  const web = webWith({ 'robot.zip': await zipOf({ ...CUBE_IN_FILES, '__MACOSX/._scene.gltf': 'x', 'textures/.DS_Store': 'x', 'textures/': null }) })
  const { files, make, arrived } = await robotOn(web)
  await make(at('robot.zip'))
  const { file, parts } = await arrived()
  expect([file, ...parts]).toEqual(['Robot/scene.gltf', 'Robot/points.bin', 'Robot/textures/Front side.png'])
  expect(await contentOf(join(files, 'Film', 'Robot'))).toEqual(buffers(CUBE_IN_FILES))
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
})

it('keeps what is in an archive apart from what came beside it, and one that holds only the model as one file', async () => {
  const web = webWith({ 'all.zip': await zipOf(SQUARE_IN_FILES), 'robot.glb': cubeGlb(), 'one.zip': await zipOf({ 'out/robot.glb': cubeGlb() }) })
  const { film, fake, robot, make, arrived } = await robotOn(web)
  await make(at('all.zip'), at('robot.glb'))
  expect(await arrived()).toMatchObject({
    file: 'Robot/robot.glb', parts: ['Robot/all/square.obj', 'Robot/all/square.mtl', 'Robot/all/pictures/Paint #1.png'],
  })
  await film.generate(robot)
  await fake.finish('Robot', [at('one.zip')])
  await expect.poll(() => film.results()).toHaveLength(2)
  expect((await film.board()).results[1]).toMatchObject({ file: 'Robot.glb', parts: [] })
})

it('writes nothing outside the folder of the model, whatever an archive says', async () => {
  const web = webWith({ 'bad.zip': await zipOf({
    'robot.glb': cubeGlb(), '../../../../out.png': PIXEL, '/tmp/higgsflow-out.png': PIXEL, '..\\..\\back.png': PIXEL, 'Run.app/run.sh': 'rm', 'link.png': { linkTo: '/etc/hosts' },
  }) })
  const { data, files, make, arrived } = await robotOn(web)
  // The backup at start is there.
  await expect.poll(() => readdir(data)).toContain('backups')
  const before = [await readdir(data), await readdir(files)]
  await make(at('bad.zip'))
  const { file, parts } = await arrived()
  expect([file, ...parts]).toEqual(['robot.glb', 'out.png', 'tmp/higgsflow-out.png', 'back.png', 'Run app/run.sh.bin'].map((name) => `Robot/${name}`))
  expect(Object.keys(await contentOf(join(files, 'Film'))).toSorted()).toEqual([file, ...parts].toSorted())
  expect([await readdir(data), (await readdir(files)).filter((name) => !['Film', '.unfinished'].includes(name))])
    .toEqual([before[0], before[1]!.filter((name) => name !== '.unfinished')])
  expect(await stat('/tmp/higgsflow-out.png').catch(() => null)).toBeNull()
})

it.each<[string, () => Promise<Content>, string, number]>([
  ['holds far more than a model', () => zipOf({ 'robot.glb': cubeGlb() }, { says: 3e9 }), 'The archive Higgsfield handed out is too large to be unpacked.', 1],
  ['holds too many files', () => zipOf(Object.fromEntries(Array.from({ length: 2001 }, (_, index) => [`${index}.png`, 'x']))), 'The archive Higgsfield handed out is too large to be unpacked.', 1],
  // Another try may bring a whole one.
  ['is damaged', async () => (await zipOf(CUBE_IN_FILES)).subarray(0, 300), 'The archive Higgsfield handed out is damaged.', 10],
  ['holds something else than it says', async () => { const zip = await zipOf({ 'robot.obj': 'v 0 0 0\n' }); zip.write('v 9', zip.indexOf('v 0')); return zip }, 'The archive Higgsfield handed out is damaged.', 10],
  ['holds no 3D model', () => zipOf({ 'a.png': PIXEL }), 'What Higgsfield handed out is no 3D model this app knows.', 10],
])('gives up after some tries on an archive that %s, and leaves nothing behind', async (_what, zip, says, fetched) => {
  const web = webWith({ 'robot.zip': await zip() })
  const { fake, film, files, robot, job } = await robotOn(web)
  await film.generate(robot)
  for (let tries = 0; tries < 10; tries++) await fake.finish('Robot', [at('robot.zip')])
  await expect.poll(job).toMatchObject({ state: 'failed', reason: `${says} You find the result on Higgsfield’s site.` })
  expect(web.asked).toHaveLength(fetched)
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  expect(fake.sent).toHaveLength(1)
})

it('keeps a model when only a file beside it cannot be had, and says which one', async () => {
  const web = webWith({ 'robot.obj': SQUARE_IN_FILES['square.obj'], 'broken.glb': cubeGlb().subarray(0, 900), 'page.png': '<html>Gone</html>' })
  const { core, fake, film, files, robot, job } = await robotOn(web)
  await film.generate(robot)
  const names = ['preview.png', 'robot.obj', 'broken.glb', 'page.png']
  for (let tries = 0; tries < 10; tries++) {
    expect(await film.results()).toEqual([])
    await fake.finish('Robot', names.map((name) => at(name)))
  }
  await expect.poll(() => film.results()).toEqual(['Robot: new'])
  const [result] = (await film.board()).results
  // Under the name it has there, although it is alone.
  expect(result).toMatchObject({ file: 'Robot/robot.obj', parts: [] })
  const reason = 'Higgsfield did not hand out everything that belongs to it: "preview.png", "broken.glb" and "page.png" are missing.'
  expect(await job()).toMatchObject({ state: 'arrived', reason })
  expect(lackingOf(result!, (await core.snapshot()).rows.jobs)).toBe(reason)
  expect((await core.snapshot()).rows.runs[0]!.state).toBe('done')
  expect(await core.missingFiles(film.id)).toEqual([])
  expect(web.asked.filter((name) => name === 'robot.obj')).toHaveLength(1)
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  expect(fake.sent).toHaveLength(1)
})

it('gives up when the model itself is what cannot be had', async () => {
  const web = webWith({ 'points.bin': Buffer.alloc(100), 'wood.png': PIXEL })
  const { fake, film, files, robot, job } = await robotOn(web)
  await film.generate(robot)
  for (let tries = 0; tries < 10; tries++) await fake.finish('Robot', ['points.bin', 'scene.gltf', 'wood.png'].map((name) => at(name)))
  await expect.poll(job).toMatchObject({ state: 'failed', reason: 'Higgsfield did not hand out the file. You find the result on Higgsfield’s site.' })
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
})

it('keeps a whole model of a kind the app does not know, because it is paid for, but no text', async () => {
  const binary = Buffer.from('BLENDER-v405\0\x01\x02 and more')
  const web = webWith({ 'robot.blend': binary, 'cloud.splat': binary, 'texture.png': PIXEL, 'error.json': '{"error":"gone"}', '7f3a': binary })
  const { core, film, fake, files, robot, make, arrived } = await robotOn(web)
  await make(at('robot.blend'))
  // Under an ending that opens nothing by itself: such a file can hold a script.
  expect(await arrived()).toMatchObject({ file: 'Robot.bin', parts: [], kind: '3d' })
  expect(await readFile(join(files, 'Film', 'Robot.bin'))).toEqual(binary)
  const next = async (...made: NamedFile[]) => {
    const before = (await film.results()).length
    await film.generate(robot)
    await fake.finish('Robot', made)
    await expect.poll(async () => (await film.results()).length).toBe(before + 1)
    return (await film.board()).results.at(-1)
  }
  expect(await next(at('texture.png'), at('cloud.splat'))).toMatchObject({ file: 'Robot/cloud.splat', parts: ['Robot/texture.png'] })
  expect(await next(at('7f3a'))).toMatchObject({ file: 'Robot 2.bin' })
  await film.generate(robot)
  await fake.finish('Robot', [at('error.json')])
  await expect.poll(async () => (await core.snapshot()).rows.jobs.at(-1)).toMatchObject({ state: 'accepted', reason: 'What Higgsfield handed out is no 3D model this app knows.' })
})

it('does not take a model for whole that was cut off', async () => {
  const web = webWith({ 'robot.glb': cubeGlb().subarray(0, 900) })
  const { fake, film, robot, job, arrived } = await robotOn(web)
  await film.generate(robot)
  await fake.finish('Robot', [at('robot.glb')])
  await expect.poll(async () => (await job()).reason).toBe('The 3D model Higgsfield handed out is not whole.')
  web.files['robot.glb'] = cubeGlb()
  await fake.finish('Robot', [at('robot.glb')])
  expect(await arrived()).toMatchObject({ file: 'Robot.glb' })
})

it('fetches a file again when a page came in its place, and the others only once', async () => {
  const web = webWith({ 'robot.obj': 'v 0 0 0\n', 'robot.glb': '<!DOCTYPE html>\n<html>Too busy</html>' })
  const { fake, film, robot, job, arrived } = await robotOn(web)
  await film.generate(robot)
  await fake.finish('Robot', [at('robot.obj'), at('robot.glb')])
  await expect.poll(async () => (await job()).reason).toBe('Higgsfield handed out a page in place of a file.')
  web.files['robot.glb'] = cubeGlb()
  await fake.finish('Robot', [at('robot.obj'), at('robot.glb')])
  expect(await arrived()).toMatchObject({ file: 'Robot/robot.glb', parts: ['Robot/robot.obj'] })
  expect(web.asked).toEqual(['robot.obj', 'robot.glb', 'robot.glb'])
})

it('asks for the room that a model with its textures may take, before anything is sent', async () => {
  let free = 400e6
  const filesFolder = await emptyFolder()
  const { core, fake, film, robot } = await robotOn(webWith({}), { filesFolder, freeSpace: async (path) => (path === filesFolder ? free : 1e12) })
  // Enough for a picture.
  const fox = await film.add('image', 'Fox', 'red')
  await film.generate(fox)
  await expect.poll(() => fake.sent).toHaveLength(1)
  await film.generate(robot)
  await expect.poll(async () => (await core.snapshot()).rows.jobs.at(-1)).toMatchObject({
    state: 'failed', sentAt: null, reason: 'There is not enough space on the disk. Free 168 MB and try again.',
  })
  expect(fake.sent).toHaveLength(1)
  free = 1e12
  await film.generate(robot)
  await expect.poll(() => fake.sent).toHaveLength(2)
})

it('waits for room when what is in an archive needs more, and does not fetch it again', async () => {
  const filesFolder = await emptyFolder()
  let free = 1e12
  const web = webWith({ 'robot.zip': () => { free = 70e6; return new Response(new Uint8Array(large)) } })
  const large = await zipOf({ 'robot.glb': cubeGlb(), 'skin.png': Buffer.alloc(5e6) })
  const { fake, film, robot, job, arrived } = await robotOn(web, { filesFolder, freeSpace: async (path) => (path === filesFolder ? free : 1e12) })
  await film.generate(robot)
  await fake.finish('Robot', [at('robot.zip')])
  await expect.poll(async () => (await job()).reason).toMatch(/^There is not enough space on the disk\. Free \d+ MB and try again\.$/)
  free = 1e12
  await fake.finish('Robot', [at('robot.zip')])
  expect(await arrived()).toMatchObject({ file: 'Robot/robot.glb' })
  expect(web.asked).toHaveLength(1)
})

it('brings a model of several files after a crash in the middle, without generating it again', async () => {
  let hangs = true
  const web = webWith({ 'robot.obj': 'v 0 0 0\n' })
  web.files['skin.png'] = (signal) => new Response(!hangs ? new Uint8Array(PIXEL) : new ReadableStream({
    start(stream) {
      stream.enqueue(new Uint8Array(PIXEL))
      signal.addEventListener('abort', () => stream.error(signal.reason))
    },
  }))
  const { fake, film, data, open, make } = await robotOn(web)
  await make(at('robot.obj'), at('skin.png'))
  await expect.poll(() => web.asked).toEqual(['robot.obj', 'skin.png'])
  const crashed = await emptyFolder()
  await cp(data, crashed, { recursive: true })
  hangs = false
  const again = await open(crashed)
  await fake.finish('Robot', [at('robot.obj'), at('skin.png')])
  await expect.poll(() => film.results(again)).toEqual(['Robot: new'])
  expect(await contentOf(join(crashed, 'files', 'Film'))).toEqual({ 'Robot/robot.obj': Buffer.from('v 0 0 0\n'), 'Robot/skin.png': PIXEL })
  expect(fake.sent).toHaveLength(1)
})
