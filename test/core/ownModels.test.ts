import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { emptyFolder, newProject, openTestCore, pictureFile, refused } from './helper'
import { undo } from './undoing'

/** A GLB says how long it is. */
function glb(content = '{"asset":{"version":"2.0"}}', length = 20 + content.length): Buffer {
  const start = Buffer.alloc(20)
  start.write('glTF')
  start.writeUInt32LE(2, 4)
  start.writeUInt32LE(length, 8)
  start.writeUInt32LE(content.length, 12)
  start.write('JSON', 16)
  return Buffer.concat([start, Buffer.from(content)])
}
/** So does an STL that is not text: 50 bytes for each triangle. */
function stl(triangles: number, length = triangles): Buffer {
  const file = Buffer.alloc(84 + 50 * length)
  file.write('solid by a careless program')
  file.writeUInt32LE(triangles, 80)
  return file
}
/** An archive whose first file has this name. */
const zip = (name: string) => Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(26), Buffer.from(`${name}\0\0`)])

it('takes 3D files of every usual format, by their content and not by their names', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Dragon')
  const files: Record<string, Buffer | string> = {
    glb: glb(),
    gltf: '\uFEFF{\n  "extensionsUsed": ["KHR_materials_unlit"],\n  "asset": { "version": "2.0" }\n}',
    obj: `# ${'made by a program with much to say '.repeat(40)}\r\n\r\nmtllib dragon.mtl\r\no Dragon\r\nv 0.5 -1 0\r\n`,
    stl: 'solid dragon\n  facet normal 0 0 1\n    outer loop\n',
    ply: 'ply\nformat ascii 1.0\nelement vertex 3\n',
    fbx: 'Kaydara FBX Binary  \0\x1a\0',
    usdz: zip('dragon.usdc'),
  }
  for (const [extension, content] of Object.entries(files)) {
    const bytes = Buffer.from(content as string)
    const { id } = await film.act('add_file', { nodeId: node, path: await pictureFile('dragon.dat', bytes) })
    expect(await readFile((await core.fileOf(id))!)).toEqual(bytes)
    expect((await film.board()).results.at(-1)).toMatchObject({ kind: '3d', status: 'kept', name: 'dragon.dat', file: expect.stringMatching(new RegExp(`\\.${extension}$`)) })
  }
  await film.act('add_file', { nodeId: node, path: await pictureFile('part.stl', stl(3)) })
  expect((await film.board()).results.at(-1)!.file).toMatch(/\.stl$/)
})

it('refuses 3D files that are cut short, and what only looks a little like one', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Dragon')
  const add = async (name: string, content: Buffer | string) =>
    refused(core, 'add_file', { nodeId: node, path: await pictureFile(name, Buffer.from(content as string)) })
  expect(await add('dragon.glb', glb().subarray(0, 40))).toBe('"dragon.glb" is damaged: its end is missing.')
  const unknown = (name: string) => `"${name}" is not a picture, video, sound or 3D model this app can open.`
  expect(await add('part.stl', stl(3, 2))).toBe(unknown('part.stl'))
  expect(await add('data.gltf', '{ "name": "a list of things" }')).toBe(unknown('data.gltf'))
  expect(await add('notes.obj', 'o brother\nwhere are you\n')).toBe(unknown('notes.obj'))
  expect(await add('film.usdz', zip('notes.txt'))).toBe(unknown('film.usdz'))
  expect(await film.results()).toEqual([])
  const scene = await film.add('video', 'Scene')
  expect(await refused(core, 'add_file', { nodeId: scene, path: await pictureFile('a.glb', glb()) }))
    .toBe('"Scene" cannot hold a 3D model. Add it to a 3D Node or put it into a Port.')
})

/** Writes files into a folder of their own. Returns where that is. */
async function folderWith(files: Record<string, string>): Promise<string> {
  const folder = await emptyFolder()
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    await writeFile(join(folder, name), content)
  }
  return folder
}
const gltf = (more: object) => JSON.stringify({ asset: { version: '2.0' }, ...more })

it('copies the files a 3D model names along with it, but none from elsewhere', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Robot')
  const add = async (path: string) => {
    await film.act('add_file', { nodeId: node, path })
    const { id, file, parts } = (await film.board()).results.at(-1)!
    return { id, file, parts }
  }
  const secret = await folderWith({ 'secret.png': 'private' })
  const scene = await folderWith({
    'my scene.gltf': gltf({
      buffers: [{ uri: 'points%201.bin' }, { uri: 'data:,x' }, {}],
      images: ['./textures/wood.png', 'textures/wood.png', 'textures/none.png', '../secret.png', `${secret}/secret.png`, `file://${secret}/secret.png`, 'link.png',
        'https://example.com/a.png', '.hidden.png', 'run.command'].map((uri) => ({ uri })).concat([null as never]),
    }),
    'points 1.bin': 'points', 'textures/wood.png': 'wood', 'mine.png': 'not asked for', '.hidden.png': 'hidden', 'run.command': 'a program',
  })
  await symlink(join(secret, 'secret.png'), join(scene, 'link.png'))
  const { id, ...robot } = await add(join(scene, 'my scene.gltf'))
  expect(robot).toEqual({ file: 'Robot/my scene.gltf', parts: ['Robot/points 1.bin', 'Robot/textures/wood.png'] })
  expect(await readFile((await core.fileOf(id, 'textures/wood.png'))!, 'utf8')).toBe('wood')
  const folder = dirname((await core.fileOf(id))!)
  expect((await readdir(folder, { recursive: true })).toSorted()).toEqual(['my scene.gltf', 'points 1.bin', 'textures', 'textures/wood.png'])

  const chair = await folderWith({
    'chair.obj': 'mtllib made of/chair wood.mtl\nmtllib none.mtl\nv 0 0 0\nusemtl Wood\nmtllib late.mtl\nf 1 1 1\n',
    'made of/chair wood.mtl': 'newmtl Wood\nKd 1 1 1\nmap_Kd -s 1 1 1 old wood.png\r\nmap_Bump -bm 0.5 pictures\\rough.png\nmap_Ks C:\\none.png\n',
    'made of/old wood.png': 'old wood', 'made of/pictures/rough.png': 'rough', 'late.mtl': 'never used',
  })
  expect(await add(join(chair, 'chair.obj'))).toMatchObject({
    file: 'Robot 2/chair.obj', parts: ['chair wood.mtl', 'old wood.png', 'pictures/rough.png'].map((name) => `Robot 2/made of/${name}`),
  })
  // One that names none stays a file of its own.
  expect(await add(join(await folderWith({ 'a.gltf': gltf({ images: 'none', buffers: 3 }) }), 'a.gltf'))).toMatchObject({ file: 'Robot.gltf', parts: [] })
  await undo(core, film.id)
  expect((await film.board()).results).toHaveLength(2)
})

it('refuses a 3D model whose shape is not with it', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Robot')
  const folder = await folderWith({ 'scene.gltf': gltf({ buffers: [{ uri: 'the%20points.bin' }] }), 'short.gltf': gltf({}).slice(0, -1) })
  const add = (name: string) => refused(core, 'add_file', { nodeId: node, path: join(folder, name) })
  expect(await add('scene.gltf')).toBe('"scene.gltf" needs the file "the points.bin", which is not in the same folder.')
  expect(await add('short.gltf')).toBe('"short.gltf" is damaged.')
  expect(await film.results()).toEqual([])
})

it('refuses a 3D model whose shape is cut short', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Robot')
  const folder = await folderWith({ 'scene.gltf': gltf({ buffers: [{ uri: 'the%20points.bin', byteLength: 11 }] }), 'the points.bin': 'ten bytes.' })
  expect(await refused(core, 'add_file', { nodeId: node, path: join(folder, 'scene.gltf') })).toBe('"the points.bin" is damaged: its end is missing.')
  // Programs may write more than they say.
  await writeFile(join(folder, 'the points.bin'), 'twelve bytes')
  await film.act('add_file', { nodeId: node, path: join(folder, 'scene.gltf') })
  expect(await film.results()).toHaveLength(1)
})

it('is not held up by a 3D model that somebody filled with blanks', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const node = await film.add('3d', 'Robot')
  const [lines, blanks] = ['\n'.repeat(200_000), ' '.repeat(200_000)]
  // Looking at each blank again from every other one would take minutes for each of these.
  const folder = await folderWith({
    'robot.obj': `mtllib a.mtl\nmtllib b.mtl\nmtllib c.mtl\nv 0 0 0\nmtllib ${blanks}\nusemtl a\n`,
    'a.mtl': `newmtl a${lines}map_Kd wood.png\n`, 'b.mtl': `map_Kd ${blanks}\n`, 'c.mtl': `map_Kd ${'x '.repeat(100_000)}\n`, 'wood.png': 'wood',
  })
  await film.act('add_file', { nodeId: node, path: join(folder, 'robot.obj') })
  expect((await film.board()).results[0]!.parts).toEqual(['a.mtl', 'b.mtl', 'c.mtl', 'wood.png'].map((name) => `Robot/${name}`))
})
