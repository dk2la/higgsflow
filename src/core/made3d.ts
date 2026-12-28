import { open } from 'node:fs/promises'
import { join, parse } from 'node:path'
import * as yauzl from 'yauzl'
import { compressionOf } from '../shared/gltf'
import { endingOf, placeOfModel } from '../shared/media'
import { contentOfEntry, isNormalFile } from './archive'
import { WrongFile } from './download'
import { beginningOf, isPartName, namesInside, startOf, type Beginning, type Files, type Piece, type Staged } from './files'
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
 * program could show what is in it. Whoever made `fetched` discards what is left in it when no more try follows.
 */
export async function stageModel(files: Files, list: NamedFile[], fetched: Fetched, signal: AbortSignal): Promise<Staged> {
  const wanted = keyed(list)
  for (const [key, { name, src }] of wanted) {
    const source = fetched.get(key) ?? (await fetchOne(files, name, src, signal))
    fetched.set(key, source)
    if (!source.isArchive) continue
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

  const pieces = [...wanted].flatMap(([key, { name }]) => {
    const { staged, pieces } = fetched.get(key)!
    // What was in an archive stays apart from what came beside it: both may have the same names.
    const folder = wanted.size > 1 && staged.path !== pieces[0]?.path ? `${parse(name).name}/` : ''
    return pieces.map((piece) => ({ ...piece, name: folder + piece.name }))
  })
  const model = await Promise.all(pieces.map(async ({ path, name }) => {
    const what = await beginningOf(path)
    const right = rightName(name, what, pieces.length === 1)
    return { path, name: right, place: (await isModel(path, right, what)) ? placeOfModel(right, await isCompressed(path, right)) : Infinity }
  }))
  // The first of those that are as good: sorting keeps their order.
  const [best] = model.toSorted((one, other) => (one.place === other.place ? 0 : one.place - other.place))
  if (!best || best.place === Infinity) throw new WrongFile('What Higgsfield handed out is no 3D model this app knows.')

  const sorted = [best, ...model.filter((each) => each !== best)]
  const inside = namesInside(sorted.map(({ name }) => name))
  try {
    return await files.gather(sorted.map(({ path }, index) => ({ path, name: inside[index]! })))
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
  if (found?.isCut) {
    await files.discard([staged])
    throw new WrongFile('What Higgsfield handed out is damaged: its end is missing.')
  }
  const source = { staged, pieces: [{ path: staged.path, name }] }
  // Some formats of 3D models are archives themselves.
  const isArchive = !found && !['usdz', '3mf'].includes(endingOf(name)) && (await startOf(staged.path)).start.toString('latin1').startsWith('PK\x03\x04')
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

/** The name with the ending for what is in the file, if it has none that says it. A single file is not called anything by others. */
function rightName(name: string, found: Beginning | undefined, isOnly: boolean): string {
  const ending = endingOf(name)
  const says = ending !== 'bin' && isPartName(name.slice(name.search(/[^/\\]*$/)))
  if (!found || (says && !(isOnly && found.kind === '3d'))) return name
  // The points of a glTF are in a file like that, and may begin like anything.
  if (ending === 'bin' && found.kind !== '3d') return name
  return `${says || ending === 'bin' ? name.slice(0, -ending.length - 1) : name}.${found.extension}`
}

async function isModel(path: string, name: string, found: Beginning | undefined): Promise<boolean> {
  if (found || placeOfModel(name, false) === Infinity) return found?.kind === '3d'
  // A server may hand out a page that says what went wrong. Only one format looks like that.
  return endingOf(name) === 'dae' || !/^\s*</.test((await startOf(path)).start.toString('latin1'))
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
