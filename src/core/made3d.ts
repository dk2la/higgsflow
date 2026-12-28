import { open } from 'node:fs/promises'
import { join, parse } from 'node:path'
import * as yauzl from 'yauzl'
import { compressionOf } from '../shared/gltf'
import { endingOf, firstModel, placeOfModel } from '../shared/media'
import { contentOfEntry, isNormalFile } from './archive'
import { WrongFile } from './download'
import { beginningOf, isPartName, isText, namesInside, startOf, UNKNOWN_FORMATS_3D, type Beginning, type Files, type Piece, type Staged } from './files'
import type { NamedFile } from './generator'

interface Source {
  staged: Staged
  /** The files in it: itself, or everything in an archive. */
  pieces: Piece[]
  /** Set until it is unpacked. */
  isArchive?: true
}
/** What was already fetched of one Result. It is kept between two tries, so that only what failed is fetched again. */
export type Fetched = Map<string, Source>

/** More than any model needs that comes as an archive. Whatever is in one could fill the disk. */
const MOST_FILES = 2000
const MOST_BYTES = 2_000_000_000
/** What a glTF file says about itself is shorter. Its points and pictures are not in there. In bytes. */
const LONGEST_JSON = 100_000_000

class DamagedArchive extends WrongFile {}
const damaged = (cause: unknown) => new DamagedArchive('The archive Higgsfield handed out is damaged.', { cause })
const TOO_LARGE = 'The archive Higgsfield handed out is too large to be unpacked.'

/**
 * Writes a 3D model that Higgsfield made, once all files it consists of are there and whole. Several get a folder, where they keep
 * their names, because they refer to each other by them. The one that is shown comes first. An archive is unpacked: otherwise no
 * program could show what is in it. Whoever made `fetched` discards what is left in it when no more try follows. With `isLast` none
 * does, so what cannot be had is left out if there is a model without it: `lacks` says so.
 */
export async function stageModel(files: Files, list: NamedFile[], fetched: Fetched, signal: AbortSignal, isLast: boolean): Promise<Staged> {
  const wanted = keyed(list)
  /** What cannot be had, and why. */
  const lost = new Map<string, WrongFile>()
  async function fetchAll(key: string, { name, src }: NamedFile): Promise<void> {
    const source = fetched.get(key) ?? (await fetchOne(files, name, src, signal))
    fetched.set(key, source)
    if (!source.isArchive) return
    try {
      fetched.set(key, await unpack(files, source.staged, signal))
    } catch (error) {
      // Whatever else was in the way, it need not be fetched again.
      if (!(error instanceof DamagedArchive)) throw error
      fetched.delete(key)
      throw error
    } finally {
      if (fetched.get(key) !== source) await files.discard([source.staged])
    }
  }
  for (const [key, file] of wanted) {
    await fetchAll(key, file).catch((error: unknown) => {
      if (!(error instanceof WrongFile)) throw error
      lost.set(key, error)
    })
  }
  const [wrong] = lost.values()
  if (wrong && !isLast) throw wrong
  const isModelLost = [...lost.keys()].some((key) => placeOfModel(wanted.get(key)!.name, false) !== Infinity)

  const pieces = [...wanted].filter(([key]) => !lost.has(key)).flatMap(([key, { name }]) => {
    const { staged, pieces } = fetched.get(key)!
    // What was in an archive stays apart from what came beside it: both may have the same names.
    const folder = wanted.size > 1 && staged.path !== pieces[0]?.path ? `${parse(name).name}/` : ''
    return pieces.map((piece) => ({ ...piece, name: folder + piece.name }))
  })
  const model = await Promise.all(pieces.map(async ({ path, name }) => {
    const what = await beginningOf(path)
    const right = rightName(name, what, pieces.length === 1)
    // Not every format can be told by its content.
    const place = !what || what.kind === '3d' ? placeOfModel(right, await isCompressed(path, right)) : Infinity
    const isUnknown = !what && place === Infinity && !isModelLost && (await isOfUnknownKind(path, name))
    return { path, name: right, place: isUnknown ? PLACE_OF_UNKNOWN : place }
  }))
  const best = firstModel(model, ({ place }) => place)
  if (!best || best.place === Infinity) {
    // The next try begins anew.
    await discardFetched(files, fetched)
    throw wrong ?? new WrongFile('What Higgsfield handed out is no 3D model this app knows.')
  }

  const sorted = [best, ...model.filter((each) => each !== best)]
  const inside = namesInside(sorted.map(({ name }) => name))
  try {
    // One that is left alone keeps its name too, by which it can be told from the others.
    const staged = await files.gather(sorted.map(({ path }, index) => ({ path, name: inside[index]! })), wanted.size > 1 || sorted.length > 1)
    if (!lost.size) return staged
    const names = [...lost.keys()].map((key) => `"${wanted.get(key)!.name}"`)
    const some = new Intl.ListFormat('en-GB').format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} others`] : names)
    return { ...staged, lacks: `Higgsfield did not hand out everything that belongs to it: ${some} ${lost.size > 1 ? 'are' : 'is'} missing.` }
  } finally {
    // They were moved.
    await discardFetched(files, fetched)
  }
}

export async function discardFetched(files: Files, fetched: Fetched): Promise<void> {
  const all = [...fetched.values()].map(({ staged }) => staged)
  fetched.clear()
  await files.discard(all)
}

/** The files by what tells them apart in every try. What comes after "?" in an address is often made anew each time. */
function keyed(list: NamedFile[]): Map<string, NamedFile> {
  const long = list.map(({ name, src }) => `${name} ${src}`)
  const short = list.map(({ name, src }) => `${name} ${src.startsWith('data:') ? src : src.split('?')[0]}`)
  return new Map(list.map((each, index) => [short.indexOf(short[index]!) === short.lastIndexOf(short[index]!) ? short[index]! : long[index]!, each]))
}

async function fetchOne(files: Files, name: string, src: string, signal: AbortSignal): Promise<Source> {
  const staged = await files.stageFrom(src, signal)
  const found = await beginningOf(staged.path)
  const start = found ? '' : (await startOf(staged.path)).start.toString('latin1')
  // A server may answer with a page that says what went wrong. Only one format looks like that.
  const isPage = /^\s*<(!doctype|html|\?xml)/i.test(start) && endingOf(name) !== 'dae'
  if (isPage || found?.isCut) {
    await files.discard([staged])
    throw new WrongFile(isPage ? 'Higgsfield handed out a page in place of a file.' : 'The 3D model Higgsfield handed out is not whole.')
  }
  const source = { staged, pieces: [{ path: staged.path, name }] }
  // Some formats of 3D models are archives themselves.
  const isArchive = start.startsWith('PK\x03\x04') && !['usdz', '3mf'].includes(endingOf(name))
  return isArchive ? { ...source, isArchive } : source
}

/** Writes the files in an archive, under names of no meaning: those it gives them may lead anywhere. */
async function unpack(files: Files, { path }: Staged, signal: AbortSignal): Promise<Source> {
  // Without `decodeStrings` it does not refuse names, which are made safe later.
  const archive = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false, decodeStrings: false }).catch((error: unknown) => { throw damaged(error) })
  // Without a listener, an error while a file is read would end the app. Whoever reads hears of it too.
  archive.on('error', () => {})
  try {
    if (archive.entryCount > MOST_FILES) throw new WrongFile(TOO_LARGE)
    const entries: { entry: yauzl.Entry; name: string }[] = []
    try {
      for await (const entry of archive.eachEntry()) {
        const name = yauzl.getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileNameRaw, entry.extraFields, false)
        // Not folders, links, and what a Mac adds.
        if (!/\/$|^__MACOSX\/|(^|\/)\.(_[^/]*|DS_Store)$/.test(name) && isNormalFile(entry)) entries.push({ entry, name })
      }
    } catch (error) {
      throw damaged(error)
    }
    // Reading stops at what an entry says, so it cannot get more.
    const bytes = entries.reduce((sum, { entry }) => sum + entry.uncompressedSize, 0)
    if (bytes > MOST_BYTES) throw new WrongFile(TOO_LARGE)
    if (!entries.every(({ entry }) => entry.canDecodeFileData())) throw new WrongFile('This app cannot unpack the archive Higgsfield handed out.')
    await files.needRoomFor(bytes)
    const content = entries.map(({ entry }, index) => ({ name: `${index}`, read: () => contentOfEntry(archive, entry, damaged) }))
    const staged = await files.stageFolder(content, signal, true)
    return { staged, pieces: entries.map(({ name }, index) => ({ path: join(staged.path, `${index}`), name })) }
  } finally {
    archive.close()
  }
}

/** After all that are known. */
const PLACE_OF_UNKNOWN = Number.MAX_VALUE
/**
 * Whether a file that does not say what it is may be a 3D model of a kind the app does not know. It is paid for, so it is kept. Only a
 * text, such as one that says no, and a file whose name says that it is a part of a model are none.
 */
const isOfUnknownKind = async (path: string, name: string): Promise<boolean> =>
  (!isPartName(lastOf(name)) || ['bin', ...UNKNOWN_FORMATS_3D].includes(endingOf(name))) && !isText((await startOf(path)).start)

/** What it is called without its folders. */
const lastOf = (name: string): string => name.slice(name.search(/[^/\\]*$/))

/** The name with the ending for what is in the file, if it has none that says it. A single file is not called anything by others. */
function rightName(name: string, found: Beginning | undefined, isOnly: boolean): string {
  const ending = endingOf(name)
  const says = ending !== 'bin' && isPartName(lastOf(name))
  if (!found || (says && !(isOnly && found.kind === '3d'))) return name
  // The points of a glTF are in a file like that, and may begin like anything.
  if (ending === 'bin' && found.kind !== '3d') return name
  return `${says || ending === 'bin' ? name.slice(0, -ending.length - 1) : name}.${found.extension}`
}

/** Whether it is a glTF that is made smaller in a way that the window cannot read. */
async function isCompressed(path: string, name: string): Promise<boolean> {
  if (!['glb', 'gltf'].includes(endingOf(name))) return false
  const { start, size } = await startOf(path)
  const isBinary = start.toString('latin1', 0, 4) === 'glTF' && start.length >= 20
  const [from, length] = isBinary ? [20, start.readUInt32LE(12)] : [0, size]
  if (from + length > size || length > LONGEST_JSON) return false
  const file = await open(path)
  try {
    const { buffer } = await file.read(Buffer.alloc(length), 0, length, from)
    return compressionOf(new TextDecoder().decode(buffer)) !== undefined
  } catch {
    // The window will say that it is damaged.
    return false
  } finally {
    await file.close()
  }
}
