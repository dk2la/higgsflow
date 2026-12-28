import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { newProject, openTestCore, pictureFile, refused } from './helper'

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
  const unknown = (name: string) => `"${name}" is not a picture, video or 3D model this app can open.`
  expect(await add('part.stl', stl(3, 2))).toBe(unknown('part.stl'))
  expect(await add('data.gltf', '{ "name": "a list of things" }')).toBe(unknown('data.gltf'))
  expect(await add('notes.obj', 'o brother\nwhere are you\n')).toBe(unknown('notes.obj'))
  expect(await add('film.usdz', zip('notes.txt'))).toBe(unknown('film.usdz'))
  expect(await film.results()).toEqual([])
  const scene = await film.add('video', 'Scene')
  expect(await refused(core, 'add_file', { nodeId: scene, path: await pictureFile('a.glb', glb()) }))
    .toBe('"Scene" cannot hold a 3D model. Add it to a 3D Node or put it into a Port.')
})
