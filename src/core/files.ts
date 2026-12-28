import { createHash } from 'node:crypto'
import { appendFile, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, parse, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Transaction } from '@electric-sql/pglite'
import type { Rows } from '../shared/changes'
import { endingOf, MEDIA_TYPES } from '../shared/media'
import { alike, nameAmongParts } from '../shared/parts'
import type { Measured } from '../shared/resultRuns'
import type { MediaKind } from '../shared/types'
import type { Staging } from './actions/action'
import { needRoom } from './diskSpace'
import { download, WrongFile, type Fetch } from './download'
import type { NamedFile } from './generator'
import { stageModel, type Fetched } from './made3d'
import { measure } from './mediaSize'
import { partsOf } from './parts3d'
import { diskIsFull, Refusal } from './refusal'
import { isWholeVideo } from './wholeVideo'

/**
 * The media of all Projects: a folder for each in the HiggsFlow folder, which the user can open without the app.
 *
 * Two steps save a file. First its content is staged: written beside the Projects under a name of no meaning, which may take
 * long. Then, inside the transaction that saves its Result, it is placed: only renamed. So a crash can leave a file without a
 * Result, but never a Result without its file. Files are never changed or deleted once their Result is saved.
 */
export interface Staged {
  /** Where the content is until it is placed. A folder for the files of a whole Project, and for several of one Result. */
  readonly path: string
  /** Says what the content is, whatever the original was called. Empty for a folder. */
  readonly extension: string
  /** The names in the folder of a Result of several files, the one to show first. */
  readonly inside?: string[]
  /** What Higgsfield did not hand out of it, in a sentence for the user. */
  readonly lacks?: string
  /** Set while it is placed. `madeFolder` is there if the folder had to be made for it. */
  placed?: { path: string; madeFolder?: string }
}

/** What a file is named after. */
type Named = Pick<Rows['results'], 'kind' | 'name'>
/** Where the files of a Result are, as it is saved in the Result. */
export type Placed = { file: string } & Pick<Rows['results'], 'parts'>
/** A staged file that belongs together with others, and what they call it. */
export interface Piece {
  path: string
  name: string
}
/** A file to write, under a name that has been checked. It may be in folders. */
interface Content {
  name: string
  read(): Promise<AsyncIterable<Uint8Array>>
}

/** Hidden, and in the same folder as the Projects, because a file can only be renamed within one disk. */
const UNFINISHED = '.unfinished'
/**
 * The names of folders that went to the Trash with their Projects, one a line. No Project gets such a name again, because a
 * backup may bring the deleted one back, which would then show the files of the other as its own. It is not in the
 * database, which forgets when a backup is restored.
 */
const TRASHED = '.trashed-folders'
const CALLED: Record<MediaKind, string> = { image: 'picture', video: 'video', audio: 'sound', '3d': '3D model' }
const FALLBACK = { project: 'Untitled project', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }

/** Of 3D models that the app keeps without knowing them. None of them can run anything. */
export const UNKNOWN_FORMATS_3D = ['splat', 'ksplat', 'spz', 'abc', '3ds']

const EXTENSIONS: Record<string, string> = Object.fromEntries(Object.entries(MEDIA_TYPES).map(([extension, type]) => [type, extension]))
/**
 * The endings a file from a Project file may have. Somebody else may have made it, and what opens as a program or a script may
 * not get into the user's folders. Every ending the app gives to a file has to be here.
 */
const MEDIA_EXTENSIONS = new Set([
  ...Object.values(EXTENSIONS), 'bin', 'fbx', 'usdz',
  // What 3D models consist of.
  'mtl', 'usd', 'usda', 'usdc', 'dae', '3mf', 'vrm', 'jpeg', 'tga', 'tif', 'tiff', 'exr', 'hdr', 'ktx2', 'dds', 'json', 'txt',
  ...UNKNOWN_FORMATS_3D,
])
const isPlainName = (name: string): boolean =>
  // oxlint-disable-next-line no-control-regex
  name !== '' && !/^\.|[\u0000-\u001f\u007f/\\:]/.test(name) && Buffer.byteLength(name) <= 255
/** Not one that Finder takes for a program. FBX models keep their pictures in "Robot.fbm". */
const isFolderName = (name: string): boolean => isPlainName(name) && !/\.(?!fbm$)[a-z]+$/i.test(name)
/** Of a file among several that belong together, which came with its name. */
export const isPartName = (name: string): boolean => isPlainName(name) && MEDIA_EXTENSIONS.has(extname(name).slice(1).toLowerCase())
/**
 * Whether the app could have saved a file of a Result there in the Project's folder: directly, or in a folder with others. It
 * leads nowhere else, is not hidden, and is no program.
 */
export function isMediaFile(path: string): boolean {
  const folders = path.split('/')
  const name = folders.pop()!
  return folders.length ? folders.every(isFolderName) && isPartName(name) : isPlainName(name) && MEDIA_EXTENSIONS.has(extname(name).slice(1))
}

/** What it takes to bring files from the web. */
interface Web {
  fetch: Fetch
  /** In bytes, on the disk that holds this folder. */
  freeSpaceAt(folder: string): Promise<number>
}

export class Files {
  readonly #root: string
  readonly #web: Web

  constructor(root: string, web: Web) {
    this.#root = root
    this.#web = web
  }

  /** Removes what a crash left unfinished. Only for when nothing is being staged. */
  tidy = (): Promise<void> => rm(join(this.#root, UNFINISHED), { recursive: true, force: true })

  /** Copies a file of the user's, unchanged, and says what it is. The files a 3D model consists of come along. Stops when the signal says so. */
  async stageFile(path: string, signal: AbortSignal): Promise<{ staged: Staged; kind: MediaKind }> {
    const { extension, kind } = await contentOf(path)
    const name = `${safeName(parse(path).name) || FALLBACK[kind]}.${extension}`
    const parts = new Map((await partsOf(path, extension)).map((part) => [alike(part), part]))
    parts.delete(alike(name))
    const sizes = [path, ...[...parts.values()].map((part) => join(dirname(path), part))].map(async (each) => (await stat(each)).size)
    // One that cannot be read says so when it is copied.
    await this.needRoomFor((await Promise.all(sizes).catch(() => [])).reduce((sum, size) => sum + size, 0))
    if (!parts.size) return { staged: await this.#stage(createReadStream(path), extension, signal), kind }
    const content = [...parts.values()].map((part) => ({ name: part, read: async () => createReadStream(join(dirname(path), part)) }))
    const staged = await this.stageFolder([{ name, read: async () => createReadStream(path) }, ...content], signal)
    return { staged: { ...staged, inside: [name, ...parts.values()] }, kind }
  }

  /** Writes a file that is given as a data URL. */
  async stageDataUrl(src: string): Promise<Staged> {
    const response = await fetch(src)
    const type = response.headers.get('content-type')?.split(';')[0] ?? ''
    return this.#stage(new Uint8Array(await response.arrayBuffer()), EXTENSIONS[type] ?? 'bin')
  }

  /** Refuses if the disk has no room for this many bytes, or if the folder cannot be written to. */
  needRoomFor = async (bytes: number): Promise<void> => needRoom(await this.#web.freeSpaceAt(await this.makeRoot()), bytes)
  /** Writes a picture that the app drew itself. */
  stagePng = (content: Uint8Array): Promise<Staged> => this.#stage(content, 'png')

  /**
   * Writes what was generated, from the web or from data URLs. Stops when the signal says so. A file from the web has to be of this
   * kind, and a video has to be whole. One that this Mac cannot play is kept as well, because it is paid for: the window says so. Only
   * 3D models can have several files. `fetched` has what is already there of them. With `isLast` no other try follows, so that a model
   * is taken without what cannot be had.
   */
  async stageMade(src: string | NamedFile[], kind: MediaKind, signal: AbortSignal, fetched: Fetched, isLast: boolean): Promise<Staged> {
    if (typeof src !== 'string') return stageModel(this, src, fetched, signal, isLast)
    return src.startsWith('data:') ? this.stageDataUrl(src) : this.#stageFromWeb(src, kind, signal)
  }

  /** Writes a file from the web, or from a data URL, whatever it is. */
  stageFrom = async (src: string, signal: AbortSignal): Promise<Staged> =>
    this.#stage(src.startsWith('data:') ? (await fetch(src)).body! : this.#fromWeb(src, signal), '')

  #fromWeb = (address: string, signal: AbortSignal) => download(this.#web.fetch, address, signal, this.needRoomFor)

  async #stageFromWeb(address: string, kind: MediaKind, signal: AbortSignal): Promise<Staged> {
    const staged = await this.stageFrom(address, signal)
    // By what it is: the address and the server may call it something else.
    const found = await (kind === 'video' ? videoIn(staged.path) : beginningOf(staged.path)).catch(() => undefined)
    if (found?.kind === kind && !found.isCut) return { ...staged, extension: found.extension }
    const extension = found?.kind !== kind && (await otherForm(staged.path, kind, found?.extension).catch(() => null))
    if (extension) return { ...staged, extension }
    await this.discard([staged])
    if (found?.kind === kind) throw new WrongFile(`The ${CALLED[kind]} Higgsfield handed out is not whole.`)
    throw new WrongFile(`What Higgsfield handed out is no ${CALLED[kind]} this app can open.`)
  }

  async #stage(content: Uint8Array | AsyncIterable<Uint8Array>, extension: string, signal?: AbortSignal): Promise<Staged> {
    const staged = { path: join(this.#root, UNFINISHED, crypto.randomUUID()), extension }
    try {
      await mkdir(join(this.#root, UNFINISHED), { recursive: true })
      // On the disk before its Result is saved, so that a power cut cannot leave an empty file of that name.
      await writeFile(staged.path, content, { flag: 'wx', flush: true, signal })
      return staged
    } catch (error) {
      await this.discard([staged])
      throw notWritten(error)
    }
  }

  /** The HiggsFlow folder, made if need be. */
  async makeRoot(): Promise<string> {
    await mkdir(this.#root, { recursive: true }).catch((error: unknown) => { throw notWritten(error) })
    return this.#root
  }

  /**
   * Writes files into one folder. Stops when the signal says so. With `flush` they are on the disk afterwards, whatever happens then,
   * which takes a moment for each.
   */
  async stageFolder(content: Content[], signal: AbortSignal, flush = false): Promise<Staged> {
    const staged = { path: join(this.#root, UNFINISHED, crypto.randomUUID()), extension: '' }
    try {
      await mkdir(staged.path, { recursive: true })
      for (const { name, read } of content) {
        const path = join(staged.path, name)
        await mkdir(dirname(path), { recursive: true })
        await pipeline(await read(), createWriteStream(path, { flags: 'wx', flush }), { signal })
      }
      return staged
    } catch (error) {
      await this.discard([staged])
      throw notWritten(error)
    }
  }

  /** Makes staged files into what one Result has: a folder with all of them, or the file itself if there is only one. Moves them. */
  async gather(pieces: Piece[], inFolder = pieces.length > 1): Promise<Staged> {
    const path = join(this.#root, UNFINISHED, crypto.randomUUID())
    const staged = inFolder ? { path, extension: '', inside: pieces.map(({ name }) => name) } : { path, extension: endingOf(pieces[0]!.name) }
    try {
      for (const { path: from, name } of pieces) {
        const to = inFolder ? join(path, name) : path
        await mkdir(dirname(to), { recursive: true })
        await rename(from, to)
      }
      return staged
    } catch (error) {
      await this.discard([staged])
      throw notWritten(error)
    }
  }

  /** Makes a staged folder the one of a Project that has none yet. If the transaction then fails, call `takeBack`. */
  async placeFolder(sql: Transaction, staged: Staged, projectId: string): Promise<void> {
    const path = join(this.#root, await this.chooseFolder(sql, projectId))
    await rename(staged.path, path).catch((error: unknown) => { throw notWritten(error) })
    staged.placed = { path }
  }

  /**
   * Gives a staged file, or the folder with those of one Result, its name in the Project's folder, made from `name`, without
   * taking one that is or was used. Returns what to save in the Result. If the transaction then fails, call `takeBack`.
   * With `again`, the same may have been tried before a crash: a file of the same content that no Result has is taken over.
   */
  async place(sql: Transaction, staged: Staged, projectId: string, { kind, name }: Named, again = false): Promise<Placed> {
    const folder = join(this.#root, await this.chooseFolder(sql, projectId))
    let madeFolder: string | undefined
    try {
      madeFolder = await mkdir(folder, { recursive: true })
      // Also those of missing files, and of Results that redo can bring back: a new file under their name would show up in
      // place of theirs.
      const { rows } = await sql.query<{ file: string }>(
        `SELECT file FROM results WHERE project_id = $1 AND file IS NOT NULL
         UNION SELECT change->'after'->>'file' FROM activity, jsonb_array_elements(changes) AS change
         WHERE project_id = $1 AND state = 'undone' AND change->>'table' = 'results' AND change->'after'->>'file' IS NOT NULL`,
        [projectId],
      )
      const used = new Set(rows.map(({ file }) => alike(file.split('/')[0]!)))
      const { inside } = staged
      for (const chosen of candidates((inside ? folderName(name) : safeName(name)) || FALLBACK[kind], staged.extension)) {
        const path = join(folder, chosen)
        if (used.has(alike(chosen)) || !((await reserve(path, inside !== undefined)) || (again && (await isSame(path, staged.path))))) continue
        await rename(staged.path, path)
        staged.placed = { path, ...(madeFolder && { madeFolder: folder }) }
        const [file, ...parts] = inside?.map((each) => `${chosen}/${each}`) ?? [chosen]
        return { file: file!, parts }
      }
    } catch (error) {
      if (madeFolder) await rmdir(folder).catch(() => {})
      throw notWritten(error)
    }
    throw new Error('There are always more names')
  }

  /** The name of the Project's folder. Chosen when the first file comes, and the same from then on. Does not make it. */
  async chooseFolder(sql: Transaction, projectId: string): Promise<string> {
    const { rows } = await sql.query<{ id: string; name: string; folder: string | null }>('SELECT id, name, folder FROM projects')
    const project = rows.find(({ id }) => id === projectId)
    if (!project) throw new Error(`There is no Project ${projectId}`)
    if (project.folder) return project.folder
    const there = await readdir(this.#root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw notWritten(error)
    })
    const used = new Set([...there, ...(await this.#trashed()), ...rows.flatMap(({ folder }) => folder ?? [])].map(alike))
    for (const folder of candidates(folderName(project.name) || FALLBACK.project)) {
      if (used.has(alike(folder))) continue
      await sql.query('UPDATE projects SET folder = $2 WHERE id = $1', [projectId, folder])
      return folder
    }
    throw new Error('There are always more names')
  }

  async #trashed(): Promise<string[]> {
    const names = await readFile(join(this.#root, TRASHED), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return ''
      throw notWritten(error)
    })
    return names.split('\n').filter(Boolean)
  }

  /** Remembers that the folder of a deleted Project had this name. Call it before the folder goes. */
  async rememberTrashed(folder: string): Promise<void> {
    if ((await this.#trashed()).includes(folder)) return
    // On a line of its own, also when the one before was cut short.
    await appendFile(join(this.#root, TRASHED), `\n${folder}\n`, { flush: true }).catch((error: unknown) => { throw notWritten(error) })
  }

  /** The folder of a Project, made if need be. */
  async makeFolder(folder: string): Promise<string> {
    const path = join(this.#root, folder)
    await mkdir(path, { recursive: true }).catch((error: unknown) => { throw notWritten(error) })
    return path
  }

  /** A name nothing in the folder has. */
  async freeName(folder: string, name: string, extension: string): Promise<string> {
    for (const file of candidates(safeName(name) || FALLBACK.project, extension)) {
      if (await isAbsent(join(this.#root, folder, file))) return file
    }
    throw new Error('There are always more names')
  }

  /** Removes an export that was made to delete a Project, and its folder if nothing else is in it. Says whether it was. */
  async removeExport(folder: string, file: string): Promise<boolean> {
    await rm(join(this.#root, folder, file), { force: true })
    return rmdir(join(this.#root, folder)).then(() => true, () => false)
  }

  /** Removes exports that a crash cut short. Only for when nothing is being exported. */
  async removeUnfinished(folder: string): Promise<void> {
    for (const name of await readdir(join(this.#root, folder))) {
      if (isUnfinishedExport(name)) await rm(join(this.#root, folder, name), { force: true })
    }
  }

  hasRoot = (): Promise<boolean> => stat(this.#root).then((root) => root.isDirectory(), () => false)

  /** Whether nothing is where the folder of a Project was. Throws if that cannot be told. */
  isGone = (folder: string): Promise<boolean> => isAbsent(join(this.#root, folder))

  /** Undoes `place` after its transaction failed, so that the files can be placed again. */
  async takeBack(all: Staged[]): Promise<void> {
    for (const staged of all.toReversed()) {
      const { placed } = staged
      if (!placed) continue
      delete staged.placed
      // Something else may have happened to the file or the folder. An unused file does no harm.
      await rename(placed.path, staged.path).catch(() => {})
      if (placed.madeFolder) await rmdir(placed.madeFolder).catch(() => {})
    }
  }

  /** Tells what is staged from anything else, by all of its files and what they are called. */
  async hashOfAll({ path, placed, inside }: Staged): Promise<string> {
    const at = placed?.path ?? path
    if (!inside) return hashOf(at)
    const hashes: string[] = []
    // One after the other, because there can be thousands.
    for (const name of inside) hashes.push(await hashOf(join(at, name)))
    return JSON.stringify([inside, hashes])
  }

  /** Removes the content of what was staged and is not placed. */
  async discard(all: Staged[]): Promise<void> {
    for (const { path } of all) await rm(path, { recursive: true, force: true }).catch(() => {})
  }

  /** The real path of a file of a Project, or `null` if it is missing or lies outside the folder of the Project. */
  async find(folder: string | null, file: string | null): Promise<string | null> {
    if (!folder || !file) return null
    try {
      const inside = await realpath(join(this.#root, folder))
      const path = await realpath(join(inside, file))
      return path.startsWith(inside + sep) && (await stat(path)).isFile() ? path : null
    } catch {
      return null
    }
  }

  async findFolder(folder: string | null): Promise<string | null> {
    if (!folder) return null
    const path = join(this.#root, folder)
    return stat(path).then((found) => (found.isDirectory() ? path : null), () => null)
  }

  /**
   * The files of a Result that are not there, or its own name if it should have a file and never got one. 3D Results from before
   * there were files need none.
   */
  async missing(folder: string | null, { file, parts, kind, name }: Pick<Rows['results'], 'file' | 'parts' | 'kind' | 'name'>): Promise<string[]> {
    if (!file) return kind === '3d' ? [] : [name]
    const all = [file, ...parts]
    const found = await Promise.all(all.map((each) => this.find(folder, each)))
    return all.filter((_, index) => found[index] === null)
  }
}

/** The file of a Result that the others call this, in the way the disk of a Mac finds it. */
export const fileCalled = ({ file, parts }: Pick<Rows['results'], 'file' | 'parts'>, name: string): string | null =>
  [file, ...parts].find((each) => each !== null && alike(nameAmongParts(each)) === alike(name)) ?? null

async function isAbsent(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
}

/** What an export is called while it is being written, beside the file it will be. */
export const unfinishedExport = (): string => `.${crypto.randomUUID()}.unfinished`
const isUnfinishedExport = (name: string): boolean => /^\.[0-9a-f-]{36}\.unfinished$/.test(name)

/** "Anna.png", "Anna 2.png", "Anna 3.png" and so on. */
function* candidates(name: string, extension?: string): Generator<string> {
  const ending = extension ? `.${extension}` : ''
  yield name + ending
  for (let number = 2; ; number++) yield `${name} ${number}${ending}`
}

/** Room for a number and an extension in the 255 bytes a name may have. */
const LONGEST = 200

/** The nearest name that every disk accepts. Empty if nothing is left. */
export function safeName(name: string): string {
  let short = ''
  // oxlint-disable-next-line no-control-regex
  const clean = name.normalize('NFC').replace(/\p{Surrogate}/gu, '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '')
  for (const letter of clean) {
    if (Buffer.byteLength(short + letter) > LONGEST) break
    short += letter
  }
  return short.replace(/[. ]+$/, '')
}

/** The same for a folder: Finder takes one called "Movie.app" for a program. */
const folderName = (name: string): string => safeName(name).replace(/\.(?=[a-z]+$)/i, ' ')

/**
 * What files that belong together are called in their folder. They refer to each other by name, so only a name that cannot be
 * kept is changed. None is left out, because the Result was paid for.
 */
export function namesInside(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((name) => {
    const segments = name.split(/[/\\]/)
    const last = segments.pop()!
    const folders = segments.flatMap((segment) => (isFolderName(segment) ? segment : folderName(segment) || []))
    const file = parse([last, safeName(last)].find(isPartName) ?? `${safeName(last) || 'File'}.bin`)
    for (const free of candidates([...folders, file.name].join('/'), file.ext.slice(1))) {
      if (used.has(alike(free))) continue
      used.add(alike(free))
      return free
    }
    throw new Error('There are always more names')
  })
}

/** Takes a name with an empty file or folder, unless something has it. Renaming alone would replace what is there. */
async function reserve(path: string, isFolder: boolean): Promise<boolean> {
  try {
    if (isFolder) await mkdir(path)
    else await (await open(path, 'wx')).close()
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
}

/** Whether a file holds this content, or is one that was only reserved. */
async function isSame(path: string, content: string): Promise<boolean> {
  const [there, ours] = await Promise.all([lstat(path), stat(content)])
  if (!there.isFile() || (there.size && there.size !== ours.size)) return false
  return !there.size || (await readFile(path)).equals(await readFile(content))
}

function notWritten(error: unknown): Refusal {
  if (error instanceof Refusal) return error
  return new Refusal(
    diskIsFull(error)
      ? 'The file was not saved because the disk is full. Free some space and try again.'
      : 'The file could not be saved in the HiggsFlow folder. Check that the folder can be written to, and try again.',
    { cause: error },
  )
}

/** What a file begins with, and the ending it gets. The first that fits counts. */
const BEGINNINGS: [begins: RegExp, extension: string, kind: MediaKind][] = [
  [/^\x89PNG\r\n/, 'png', 'image'],
  [/^\xff\xd8\xff/, 'jpg', 'image'],
  [/^GIF8[79]a/, 'gif', 'image'],
  [/^RIFF[^]{4}WEBP/, 'webp', 'image'],
  [/^[^]{4}ftypavi[fs]/, 'avif', 'image'],
  [/^[^]{4}ftypM4[AB]/, 'm4a', 'audio'],
  // The same container also holds other pictures and sounds, which are told apart by the four letters after "ftyp".
  [/^[^]{4}(ftypqt {2}|moov|mdat|wide)/, 'mov', 'video'],
  [/^[^]{4}ftyp(iso[\dm]|mp4[12]|avc1|M4V|MSNV|XAVC|dash|3g[p2])/, 'mp4', 'video'],
  [/^[^]E\xdf\xa3[^]{0,60}\x42\x82[^]{1,8}webm/, 'webm', 'video'],
  [/^glTF/, 'glb', '3d'],
  [/^(\xef\xbb\xbf)?\s*\{\s*"(asset|scenes?|nodes|meshes|accessors|buffers|bufferViews|materials|textures|images|samplers|skins|animations|cameras|extensions(Used|Required)?|extras)"\s*:/, 'gltf', '3d'],
  [/^(Kaydara FBX Binary|; FBX \d)/, 'fbx', '3d'],
  [/^ply\r?\n/, 'ply', '3d'],
  [/^\s*solid\b.*\s+(facet|endsolid)\b/, 'stl', '3d'],
  // An archive whose first file is the model.
  [/^PK[^]{28}[ -\xff]{0,250}\.usd[ac]?/, 'usdz', '3d'],
  // It does not say what it is, but its points come before anything that is not a name or a remark.
  [/^(\s*(#|(mtllib|usemtl|o|g|s)\b).*\r?\n)*\s*v([ \t]+-?[\d.]+(e[+-]?\d+)?){3}/, 'obj', '3d'],
  [/^RIFF[^]{4}WAVE/, 'wav', 'audio'],
  [/^fLaC/, 'flac', 'audio'],
  // What the first page holds: there are videos of this kind too, which the app cannot play.
  [/^OggS[^]{24}([^]vorbis|OpusHead|[^]FLAC)/, 'ogg', 'audio'],
  // Both begin with the same eleven bits. The two after the next two tell them apart.
  [/^\xff[\xf0\xf1\xf8\xf9]/, 'aac', 'audio'],
  [/^(ID3|\xff[\xe2\xe3\xf2\xf3\xfa\xfb])/, 'mp3', 'audio'],
  [/^BM/, 'bmp', 'image'],
  [/<svg[\s>]/, 'svg', 'image'],
]

/** The same for two files with the same content. */
export async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}
/** The same for what is staged. Of several files it is the first, by which Higgsfield knows all of them. */
export const hashOfStaged = ({ path, inside }: Staged): Promise<string> => hashOf(inside ? join(path, inside[0]!) : path)

/**
 * The ending for what was handed out as this kind and does not begin like it, or `null` if it is none. The containers of videos
 * can hold only a sound, and a picture can move. What the app does not know, such as the bare samples some Models offer, nobody can see or
 * play here, but it is paid for. Only a text, such as a page that says no, and a file of another kind are not kept.
 */
async function otherForm(path: string, kind: MediaKind, extension: string | undefined): Promise<string | null> {
  if (kind === 'audio' && (extension === 'mp4' || extension === 'mov')) return 'm4a'
  if (kind === 'audio' && extension === 'webm') return 'bin'
  if (kind === 'video' && extension === 'gif') return 'gif'
  if (kind === '3d' || extension) return null
  return isText((await startOf(path)).start) ? null : 'bin'
}

/** Whether nothing in it speaks against it. */
export const isText = (start: Buffer): boolean => !start.some((byte) => byte < 9)

/** What a file is, by its content: names can be wrong. */
async function contentOf(path: string): Promise<{ extension: string; kind: MediaKind }> {
  const name = basename(path)
  const found = await beginningOf(path).catch((error: unknown) => {
    throw new Refusal(`"${name}" could not be read.`, { cause: error })
  })
  if (!found) throw new Refusal(`"${name}" is not a picture, video, sound or 3D model this app can open.`)
  // Phones and some programs write a sound as they write a video, and only its name says that there is no picture in it.
  if (found.extension === 'mp4' && /\.m4[ab]$/i.test(name)) return { extension: 'm4a', kind: 'audio' }
  if (found.isCut || (found.kind === 'video' && !(await isWholeVideo(path, found.extension).catch(() => false)))) throw new Refusal(`"${name}" is damaged: its end is missing.`)
  return found
}

/** What a file is, going by how it begins. */
export interface Beginning {
  extension: string
  kind: MediaKind
  isCut?: boolean
}
/** `undefined` if it is nothing the app can open, or does not say it. */
export async function beginningOf(path: string): Promise<Beginning | undefined> {
  const { start, size } = await startOf(path)
  // An STL that is not text says nothing but how many triangles it has, and those make its length.
  if (start.length >= 84 && size === 84 + 50 * start.readUInt32LE(80)) return { extension: 'stl', kind: '3d' }
  const text = start.toString('latin1')
  const found = BEGINNINGS.find(([begins]) => begins.test(text))
  if (!found) return undefined
  const [, extension, kind] = found
  return { extension, kind, isCut: extension === 'glb' && (start.length < 12 || size < start.readUInt32LE(8)) }
}

/** Videos that Higgsfield could hand out and nobody has seen from it: any other MP4, and Matroska. The user cannot add them. */
const OTHER_VIDEOS: [begins: RegExp, extension: string][] = [
  [/^[^]{4}ftyp(?!hei|he[vi][cxms]|mif|msf|avi|M4[AB])/, 'mp4'],
  [/^[^]E\xdf\xa3[^]{0,60}\x42\x82[^]{1,8}matroska/, 'mkv'],
]

/** The same for the file of a video that was generated, and whether all of it is there. `undefined` for one that is something else. */
async function videoIn(path: string): Promise<Awaited<ReturnType<typeof beginningOf>>> {
  let found = await beginningOf(path)
  if (!found) {
    const text = (await startOf(path)).start.toString('latin1')
    const other = OTHER_VIDEOS.find(([begins]) => begins.test(text))
    if (other) found = { extension: other[1], kind: 'video' }
  }
  return found?.kind === 'video' ? { ...found, isCut: !(await isWholeVideo(path, found.extension)) } : found
}

/** Enough to get past the remarks some programs begin a file with. */
const START = 4096

export async function startOf(path: string): Promise<{ start: Buffer; size: number }> {
  // Anything else, such as a pipe, might never end.
  if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('Not a file')
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(START), 0, START, 0)
    return { start: buffer.subarray(0, bytesRead), size: (await file.stat()).size }
  } finally {
    await file.close()
  }
}

/** The name of a Project's folder, or `null` if it has had no file yet. */
export async function folderOf(sql: Transaction, projectId: string): Promise<string | null> {
  return (await sql.query<{ folder: string | null }>('SELECT folder FROM projects WHERE id = $1', [projectId])).rows[0]?.folder ?? null
}

/** Tells which files of a Result are no longer where they should be. */
export const missingIn = (files: Files, sql: Transaction) => async (result: Rows['results']): Promise<string[]> =>
  files.missing(await folderOf(sql, result.projectId), result)

/** How large a Result is, as its file says. */
export const measureIn = (files: Files, sql: Transaction) => async ({ projectId, file }: Pick<Rows['results'], 'projectId' | 'file'>): Promise<Measured | null> => {
  const path = await files.find(await folderOf(sql, projectId), file)
  return path === null ? null : measure(path)
}

/** The same for one that is saved already, outside of the transaction that needs it: a file can take a moment to read. `undefined` if there is none. */
export async function measureSaved(files: Files, read: Staging['read'], id: string): Promise<{ measured: Measured | null } | undefined> {
  const saved = await read(async (rows, sql) => {
    const result = await rows.get('results', id)
    return result && { folder: await folderOf(sql, result.projectId), file: result.file }
  })
  if (!saved) return undefined
  const path = await files.find(saved.folder, saved.file)
  return { measured: path === null ? null : await measure(path) }
}
