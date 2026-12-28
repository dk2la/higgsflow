import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, posix, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { isMediaFile } from './files'
import { Refusal } from './refusal'

/**
 * The other files of a 3D model of the user's, by the names it calls them. Only those that are beside it or in folders there:
 * anybody may have made the model, and it must not bring along a file from elsewhere on the Mac. A picture that is not there is
 * left out. Without its shape the model is refused.
 */
export async function partsOf(path: string, extension: string): Promise<string[]> {
  const folder = await realpath(dirname(path))
  /** The name of a file that is there and may come along, or `null`. */
  async function find(name: string): Promise<string | null> {
    const plain = posix.normalize(name.replaceAll('\\', '/'))
    if (!isMediaFile(`folder/${plain}`)) return null
    try {
      const found = await realpath(join(folder, plain))
      return found.startsWith(folder + sep) && (await stat(found)).isFile() ? plain : null
    } catch {
      return null
    }
  }
  if (extension === 'gltf') return partsOfGltf(path, find)
  return extension === 'obj' ? partsOfObj(path, find) : []
}

type Find = (name: string) => Promise<string | null>
const isThere = (name: string | null): name is string => name !== null

async function partsOfGltf(path: string, find: Find): Promise<string[]> {
  const { buffers, images } = await readFile(path, 'utf8').then((text) => JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>)
    .catch((error: unknown) => { throw new Refusal(`"${basename(path)}" is damaged.`, { cause: error }) })
  const shapes = addressesIn(buffers)
  const found = await Promise.all(shapes.map((address) => find(nameIn(address))))
  const lost = shapes.find((_, index) => found[index] === null)
  if (lost !== undefined) throw new Refusal(`"${basename(path)}" needs the file "${nameIn(lost)}", which is not in the same folder.`)
  for (const [index, address] of shapes.entries()) {
    const { byteLength } = (buffers as { uri?: unknown; byteLength?: unknown }[]).find(({ uri }) => uri === address)!
    if (typeof byteLength === 'number' && (await stat(join(dirname(path), found[index]!))).size < byteLength) {
      throw new Refusal(`"${nameIn(address)}" is damaged: its end is missing.`)
    }
  }
  return [...found, ...(await Promise.all(addressesIn(images).map((address) => find(nameIn(address)))))].filter(isThere)
}

/** What a list in a glTF file asks for, without what is in the file itself. */
const addressesIn = (list: unknown): string[] => (Array.isArray(list) ? list : []).flatMap((each: { uri?: unknown } | null) =>
  (typeof each?.uri === 'string' && !each.uri.startsWith('data:') ? each.uri : []))

/** Addresses may be written like those of the web: "Wood%201.png". */
function nameIn(address: string): string {
  try {
    return decodeURIComponent(address)
  } catch {
    return address
  }
}

/** An OBJ names files that say what it is made of, and those name pictures. */
async function partsOfObj(path: string, find: Find): Promise<string[]> {
  const names: string[] = []
  const lines = createInterface({ input: createReadStream(path) })
  for await (const line of lines) {
    // Anybody may have written it. Whatever it holds, no pattern here may look at the same blanks again and again.
    const [, name] = /^\s*mtllib\s+(\S.*)/.exec(line) ?? []
    if (name) names.push(name.trimEnd())
    // They are named before they are used.
    if (/^\s*usemtl\s/.test(line)) break
  }
  const materials = (await Promise.all(names.map(find))).filter(isThere)
  const pictures = await Promise.all(materials.map(async (name) => {
    const text = await readFile(join(dirname(path), name), 'utf8')
    const asked = [...text.matchAll(/^[ \t]*(?:map_\w+|bump|norm|disp|decal|refl)[ \t]+(\S.*)/gim)].map(([, rest]) => rest!.trimEnd())
    return Promise.all(asked.map((rest) => pictureIn(rest, (picture) => find(posix.join(posix.dirname(name), picture.replaceAll('\\', '/'))))))
  }))
  return [...materials, ...pictures.flat().filter(isThere)]
}

/** Options may come before the name, and both may have spaces: "-s 1 1 1 old wood.png". */
async function pictureIn(rest: string, find: Find): Promise<string | null> {
  // No path is longer.
  if (rest.length > 1024) return null
  const words = rest.split(/\s+/)
  for (let first = 0; first < words.length; first++) {
    const found = await find(words.slice(first).join(' '))
    if (found !== null) return found
  }
  return null
}
