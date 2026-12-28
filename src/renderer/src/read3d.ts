import { type BufferGeometry, DoubleSide, LoadingManager, Mesh, type MeshPhongMaterial, MeshStandardMaterial, type Object3D, Points, PointsMaterial } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import type { Format3d } from '../../shared/media'

/** Where the content of a model is. */
export interface Source3d {
  format: Format3d
  /** The address of its file. */
  url: string
  /** The address of another of its files, by the name the model gives it. `null` if it has none of that name. */
  partUrl(name: string): string | null
}

/** Why a file could not be read, when it may still be a good one: it needs something this app does not have. */
export class NotReadable extends Error {}

/** What a model is made of that does not say so. Not white, or the light would hide its shape. */
export const CLAY = 0xc9c6c1

/** Ways to make files smaller that need programs of their own to read. */
const COMPRESSED = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_texture_basisu']

/**
 * Reads a model. Rejects if the file is damaged, with `NotReadable` if it may not be.
 *
 * Anybody may have made it, so nothing it asks for is loaded except its own files and what is inside them. The page has no way
 * to the network anyway, but could be made to read files of the Mac.
 */
export async function readModel({ format, url, partUrl }: Source3d): Promise<{ model: Object3D; isIncomplete: boolean }> {
  let isIncomplete = false
  const manager = new LoadingManager()
  manager.onError = () => { isIncomplete = true }
  manager.setURLModifier((asked) => {
    if (/^(blob|data):/.test(asked)) return asked
    const found = partUrl(asked)
    if (found !== null) return found
    isIncomplete = true
    throw new NotReadable(`The model asks for a file it did not come with: ${asked}`)
  })
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The file could not be loaded: ${response.status}`)
  const content = await response.arrayBuffer()
  const model = await READERS[format](content, manager)
  return { model, isIncomplete }
}

const READERS: Record<Format3d, (content: ArrayBuffer, manager: LoadingManager) => Promise<Object3D> | Object3D> = {
  glb: readGltf,
  gltf: readGltf,
  obj(content, manager) {
    const model = new OBJLoader(manager).parse(new TextDecoder().decode(content))
    model.traverse((part) => {
      if (part instanceof Mesh && !hasColours(part.geometry as BufferGeometry)) for (const each of [part.material as MeshPhongMaterial].flat()) each.color.set(CLAY)
    })
    return model
  },
  stl(content) {
    const model = solid(new STLLoader().parse(content))
    // Made for 3D printing, where up is another direction.
    model.rotation.x = -Math.PI / 2
    return model
  },
  ply(content) {
    const shape = new PLYLoader().parse(content)
    // Those of scanners often hold only points.
    const hasFaces = /\nelement face [1-9]/.test(new TextDecoder('latin1').decode(content.slice(0, 4096)))
    return hasFaces ? solid(shape) : new Points(shape, new PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: hasColours(shape) }))
  },
}

async function readGltf(content: ArrayBuffer, manager: LoadingManager): Promise<Object3D> {
  const compressed = neededBy(content).find((name) => COMPRESSED.includes(name))
  if (compressed) throw new NotReadable(`The model is compressed with ${compressed}`)
  return (await new GLTFLoader(manager).parseAsync(content, '')).scene
}

/** The extensions without which a glTF file cannot be shown. */
function neededBy(content: ArrayBuffer): string[] {
  const isBinary = new TextDecoder().decode(content.slice(0, 4)) === 'glTF'
  // After a header of 12 bytes comes the length of the JSON text, a word that says what it is, and the text.
  const json = isBinary ? content.slice(20, 20 + new DataView(content).getUint32(12, true)) : content
  const { extensionsRequired } = JSON.parse(new TextDecoder().decode(json)) as { extensionsRequired?: unknown }
  return Array.isArray(extensionsRequired) ? extensionsRequired.map(String) : []
}

/** Files that hold only a shape say nothing about what it is made of. Some have a colour for each corner. */
function solid(shape: BufferGeometry): Mesh {
  if (!shape.attributes.normal) shape.computeVertexNormals()
  const colour = hasColours(shape) ? { vertexColors: true } : { color: CLAY }
  return new Mesh(shape, new MeshStandardMaterial({ roughness: 0.75, side: DoubleSide, ...colour }))
}
const hasColours = (shape: BufferGeometry): boolean => shape.attributes.color !== undefined
