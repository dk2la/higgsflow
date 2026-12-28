import { crc32, deflateSync } from 'node:zlib'

/** Small 3D models, made here so that everything about them is known. */

/** The sides of the cube and the colour of each. `out` is where a side looks: x is to the left of the model, y up, z to its front. */
const SIDES = [
  { colour: [1, 0, 0], out: [0, 0, 1], up: [0, 1, 0] }, // front: red
  { colour: [1, 1, 0], out: [0, 0, -1], up: [0, 1, 0] }, // back: yellow
  { colour: [0, 1, 0], out: [1, 0, 0], up: [0, 1, 0] }, // its left: green
  { colour: [1, 0, 1], out: [-1, 0, 0], up: [0, 1, 0] }, // its right: magenta
  { colour: [0, 0, 1], out: [0, 1, 0], up: [0, 0, -1] }, // above: blue
  { colour: [0, 1, 1], out: [0, -1, 0], up: [0, 0, 1] }, // below: cyan
] as const

const cross = ([a, b, c]: readonly number[], [x, y, z]: readonly number[]) => [b! * z! - c! * y!, c! * x! - a! * z!, a! * y! - b! * x!]

/** A picture of one colour. */
export function onePixel([red, green, blue]: readonly [number, number, number]): Buffer {
  const chunk = (name: string, content: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), content])
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(content.length)
    check.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, check])
  }
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0, red, green, blue]))), chunk('IEND', Buffer.alloc(0)),
  ])
}

interface Cube {
  /** On its front, in place of the red: a picture inside the file, or the address of one. */
  front?: Buffer | string
  /** Extensions a program has to know to show it. */
  needs?: string[]
  /** Where its shape is, if not in the file itself. */
  shapeAt?: string
}

/** A cube of 12 triangles with a side length of 20, away from the origin. */
function cube({ front, needs, shapeAt }: Cube) {
  const shape = Buffer.concat(SIDES.map(({ out, up }) => {
    const right = cross(up, out)
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
    const points = corners.map(([x, y]) => [0, 1, 2].map((axis) => 100 + 10 * (out[axis]! + x * right[axis]! + y * up[axis]!)))
    const flat = [...points, ...corners.map(() => out)].flat()
    return Buffer.concat([Buffer.from(new Float32Array([...flat, 0, 1, 1, 1, 1, 0, 0, 0]).buffer), Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer)])
  }))
  const inside = Buffer.isBuffer(front) ? front : Buffer.alloc(0)
  const content = Buffer.concat([shape, inside])
  const PER_SIDE = 4 * 12 + 4 * 12 + 4 * 8 + 12
  const json = {
    asset: { version: '2.0' },
    ...(needs && { extensionsUsed: needs, extensionsRequired: needs }),
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: SIDES.map((_, side) => ({
      attributes: { POSITION: side * 4, NORMAL: side * 4 + 1, TEXCOORD_0: side * 4 + 2 }, indices: side * 4 + 3, material: side,
    })) }],
    materials: SIDES.map(({ colour }, side) => ({ pbrMetallicRoughness: {
      metallicFactor: 0, roughnessFactor: 1, ...(side === 0 && front !== undefined ? { baseColorTexture: { index: 0 } } : { baseColorFactor: [...colour, 1] }),
    } })),
    ...(front !== undefined && { textures: [{ source: 0 }], images: [typeof front === 'string' ? { uri: front } : { bufferView: 1, mimeType: 'image/png' }] }),
    accessors: SIDES.flatMap((_, side) => [
      { bufferView: 0, byteOffset: side * PER_SIDE, componentType: 5126, count: 4, type: 'VEC3', min: [90, 90, 90], max: [110, 110, 110] },
      { bufferView: 0, byteOffset: side * PER_SIDE + 48, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 0, byteOffset: side * PER_SIDE + 96, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 0, byteOffset: side * PER_SIDE + 128, componentType: 5123, count: 6, type: 'SCALAR' },
    ]),
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: shape.length }, ...(inside.length ? [{ buffer: 0, byteOffset: shape.length, byteLength: inside.length }] : [])],
    buffers: [{ byteLength: content.length, ...(shapeAt !== undefined && { uri: shapeAt }) }],
  }
  return { json, content }
}

/** The cube as one file. */
export function cubeGlb(how: Cube = {}): Buffer {
  const { json, content } = cube(how)
  const chunk = (name: string, body: Buffer, filler: string) => {
    const padded = Buffer.concat([body, Buffer.from(filler.repeat((4 - (body.length % 4)) % 4))])
    const head = Buffer.alloc(8)
    head.writeUInt32LE(padded.length)
    head.write(name, 4, 'latin1')
    return Buffer.concat([head, padded])
  }
  const chunks = Buffer.concat([chunk('JSON', Buffer.from(JSON.stringify(json)), ' '), chunk('BIN\0', content, '\0')])
  const head = Buffer.alloc(12)
  head.write('glTF')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(12 + chunks.length, 8)
  return Buffer.concat([head, chunks])
}

/** The cube as text, with its shape inside or at another address. */
export function cubeGltf(how: Cube = {}): string {
  const { json, content } = cube(how)
  if (how.shapeAt === undefined) json.buffers[0]!.uri = `data:application/octet-stream;base64,${content.toString('base64')}`
  return JSON.stringify(json)
}

/** The same as several files: the glTF, its shape and the picture on its front, which is blue. */
export const CUBE_IN_FILES = {
  'scene.gltf': cubeGltf({ front: 'textures/Front%20side.png', shapeAt: 'points.bin' }),
  'points.bin': cube({}).content,
  'textures/Front side.png': onePixel([0, 0, 255]),
}

/** A square that looks to the front, with a green picture on it that its own file for materials names. */
export const SQUARE_IN_FILES = {
  'square.obj': 'mtllib square.mtl\nv -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl Paint\nf 1/1 2/2 3/3 4/4\n',
  'square.mtl': 'newmtl Paint\nKd 1 1 1\nmap_Kd pictures\\Paint #1.png\n',
  'pictures/Paint #1.png': onePixel([0, 255, 0]),
}

/** One triangle in each of the other formats the app shows. */
export const TRIANGLES = {
  obj: 'o Triangle\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',
  stl: 'solid triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid triangle\n',
  ply: 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n',
}
