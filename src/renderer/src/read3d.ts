import { type BufferGeometry, DoubleSide, LoadingManager, Mesh, type MeshPhongMaterial, MeshStandardMaterial, type Object3D, Points, PointsMaterial } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { compressionOf } from '../../shared/gltf'
import type { Format3d } from '../../shared/media'

/** Where the content of a model is. */
export interface Source3d {
  format: Format3d
  /** The address of its file. */
  url: string
  /** The address of another of its files, by the address the model gives it. `null` if it has none there. */
  partUrl(address: string): string | null
}

/** Why a file could not be read, when it may still be a good one: it needs something this app does not have. */
export class NotReadable extends Error {}

/** What a model is made of that does not say so. Not white, or the light would hide its shape. */
export const CLAY = 0xc9c6c1

/**
 * Reads a model. Rejects if the file is damaged, with `NotReadable` if it may not be.
 *
 * Anybody may have made it, so nothing it asks for is loaded except its own files and what is inside them. The page has no way
 * to the network anyway, but could be made to read files of the Mac.
 */
export async function readModel({ format, url, partUrl }: Source3d): Promise<{ model: Object3D; isIncomplete: boolean }> {
  let isIncomplete = false
  const files: OtherFiles = {
    manager: new LoadingManager(),
    find(address) {
      const found = /^(blob|data):/.test(address) ? address : partUrl(address)
      if (found === null) isIncomplete = true
      return found
    },
  }
  files.manager.onError = () => { isIncomplete = true }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The file could not be loaded: ${response.status}`)
  const model = await READERS[format](await response.arrayBuffer(), files)
  return { model, isIncomplete }
}

/** The way to everything a model asks for. */
interface OtherFiles {
  /** Every loader of the library gets it. Its addresses have to go through `find`. */
  manager: LoadingManager
  /** Where the file at this address is, or `null` if the model did not come with it. */
  find(address: string): string | null
}

const READERS: Record<Format3d, (content: ArrayBuffer, files: OtherFiles) => Promise<Object3D> | Object3D> = {
  glb: readGltf,
  gltf: readGltf,
  obj: readObj,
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

async function readGltf(content: ArrayBuffer, { manager, find }: OtherFiles): Promise<Object3D> {
  manager.setURLModifier((address) => {
    const found = find(address)
    if (found === null) throw new NotReadable(`The model asks for a file it did not come with: ${address}`)
    return found
  })
  const json = jsonOf(content)
  const compressed = compressionOf(json)
  if (compressed) throw new NotReadable(`The model is compressed with ${compressed}`)
  if (pointsWithoutContent(json) > MOST_WITHOUT_CONTENT) throw new NotReadable('The model has too many points that are not in its file')
  return (await new GLTFLoader(manager).parseAsync(content, '')).scene
}

/** The library makes room for them all at once, however small the file is. Honest models have only few of them. */
const MOST_WITHOUT_CONTENT = 1e6
/** How many points, or the like, a glTF names without giving them. They are all zero then. */
function pointsWithoutContent(json: string): number {
  const { accessors } = JSON.parse(json) as { accessors?: unknown }
  return (Array.isArray(accessors) ? (accessors as ({ bufferView?: unknown; count?: unknown } | null)[]) : [])
    .reduce((sum, each) => sum + (each?.bufferView === undefined ? Number(each?.count) || 0 : 0), 0)
}

/** What a glTF file says about itself. */
function jsonOf(content: ArrayBuffer): string {
  const isBinary = new TextDecoder().decode(content.slice(0, 4)) === 'glTF'
  // After a header of 12 bytes comes the length of the JSON text, a word that says what it is, and the text.
  return new TextDecoder().decode(isBinary ? content.slice(20, 20 + new DataView(content).getUint32(12, true)) : content)
}

/** What it is made of is in a file of its own, which names pictures. */
async function readObj(content: ArrayBuffer, { manager, find }: OtherFiles): Promise<Object3D> {
  const text = new TextDecoder().decode(content)
  const loader = new OBJLoader(manager)
  // Names are written as they are, some by programs for Windows.
  const findNamed = (name: string) => find(name.startsWith('data:') ? name : name.split(/[\\/]/).map(encodeURIComponent).join('/'))
  // An address where nothing is, so that the rest of the model is shown.
  manager.setURLModifier((name) => findNamed(name) ?? 'blob:nothing')
  // Anybody may have written it: a pattern that goes over empty lines would look at the same ones again and again.
  const name = /^[ \t]*mtllib[ \t]+(\S.*)/m.exec(text)?.[1]?.trimEnd()
  const url = name === undefined ? null : findNamed(name)
  const known = url === null ? null : new MTLLoader(manager).parse(await (await fetch(url)).text(), name!.slice(0, name!.search(/[^\\/]*$/)))
  if (known) {
    let isLoading = false
    manager.onStart = () => { isLoading = true }
    known.preload()
    loader.setMaterials(known)
    if (isLoading) await new Promise<void>((resolve) => { manager.onLoad = resolve })
  }
  const model = loader.parse(text)
  model.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const materials = [part.material as MeshPhongMaterial].flat().map((each) => {
      if (!known?.materials[each.name] && !each.vertexColors) each.color.set(CLAY)
      return inOurLight(each)
    })
    part.material = Array.isArray(part.material) ? materials : materials[0]!
  })
  return model
}

/** The library reads this format into materials of an older kind, which much of the light does not reach. */
const inOurLight = ({ name, color, map, bumpMap, bumpScale, normalMap, emissive, emissiveMap, alphaMap, opacity, transparent, side, vertexColors, flatShading }: MeshPhongMaterial) =>
  new MeshStandardMaterial({
    name, color, map, bumpMap, bumpScale, normalMap, emissive, emissiveMap, alphaMap, opacity, transparent, side, vertexColors, flatShading, roughness: 0.75,
  })

/** Files that hold only a shape say nothing about what it is made of. Some have a colour for each corner. */
function solid(shape: BufferGeometry): Mesh {
  if (!shape.attributes.normal) shape.computeVertexNormals()
  const colour = hasColours(shape) ? { vertexColors: true } : { color: CLAY }
  return new Mesh(shape, new MeshStandardMaterial({ roughness: 0.75, side: DoubleSide, ...colour }))
}
const hasColours = (shape: BufferGeometry): boolean => shape.attributes.color !== undefined
