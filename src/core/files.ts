import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { basename, isAbsolute, join, sep } from 'node:path'
import type { Transaction } from '@electric-sql/pglite'
import type { Rows } from '../shared/changes'
import { diskIsFull, Refusal } from './refusal'

/**
 * The media of all Projects: a folder for each in the HiggsFlow folder, which the user can open without the app.
 *
 * Two steps save a file. First its content is staged: written beside the Projects under a name of no meaning, which may take
 * long. Then, inside the transaction that saves its Result, it is placed: only renamed. So a crash can leave a file without a
 * Result, but never a Result without its file. Files are never changed or deleted once their Result is saved.
 */
export interface Staged {
  /** Where the content is until it is placed. */
  readonly path: string
  /** Says what the content is, whatever the original was called. */
  readonly extension: string
  /** Set while it is placed. `madeFolder` is there if the folder had to be made for it. */
  placed?: { path: string; madeFolder?: string }
}

/** What a file is named after. */
type Named = Pick<Rows['results'], 'kind' | 'name'>

/** Hidden, and in the same folder as the Projects, because a file can only be renamed within one disk. */
const UNFINISHED = '.unfinished'
const FALLBACK = { project: 'Untitled project', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp',
  'image/svg+xml': 'svg', 'model/obj': 'obj',
}

export class Files {
  readonly #root: string

  constructor(root: string) {
    this.#root = root
  }

  /** Removes what a crash left unfinished. Only for when nothing is being staged. */
  tidy = (): Promise<void> => rm(join(this.#root, UNFINISHED), { recursive: true, force: true })

  /** Copies a picture of the user's, unchanged. */
  async stagePicture(path: string): Promise<Staged> {
    const extension = await pictureExtension(path)
    return this.#stage(createReadStream(path), extension)
  }

  /** Writes a file that is given as a data URL. */
  async stageDataUrl(src: string): Promise<Staged> {
    const response = await fetch(src)
    const type = response.headers.get('content-type')?.split(';')[0] ?? ''
    return this.#stage(new Uint8Array(await response.arrayBuffer()), EXTENSIONS[type] ?? 'bin')
  }

  async #stage(content: Uint8Array | NodeJS.ReadableStream, extension: string): Promise<Staged> {
    const staged = { path: join(this.#root, UNFINISHED, crypto.randomUUID()), extension }
    try {
      await mkdir(join(this.#root, UNFINISHED), { recursive: true })
      await writeFile(staged.path, content, { flag: 'wx' })
      return staged
    } catch (error) {
      await this.discard([staged])
      throw notWritten(error)
    }
  }

  /**
   * Gives a staged file its name in the Project's folder, made from `name`, without taking one that is or was used.
   * Returns the path to save in the Result. If the transaction then fails, call `takeBack`.
   * With `again`, the same may have been tried before a crash: a file of the same content that no Result has is taken over.
   */
  async place(sql: Transaction, staged: Staged, projectId: string, { kind, name }: Named, again = false): Promise<string> {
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
      const used = new Set(rows.map(({ file }) => alike(file)))
      for (const file of candidates(safeName(name) || FALLBACK[kind], staged.extension)) {
        const path = join(folder, file)
        if (used.has(alike(file)) || !((await reserve(path)) || (again && (await isSame(path, staged.path))))) continue
        await rename(staged.path, path)
        staged.placed = { path, ...(madeFolder && { madeFolder: folder }) }
        return file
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
    const used = new Set([...there, ...rows.flatMap(({ folder }) => folder ?? [])].map(alike))
    // Finder takes a folder called "Movie.app" for a program.
    const name = safeName(project.name).replace(/\.(?=[a-z]+$)/i, ' ') || FALLBACK.project
    for (const folder of candidates(name)) {
      if (used.has(alike(folder))) continue
      await sql.query('UPDATE projects SET folder = $2 WHERE id = $1', [projectId, folder])
      return folder
    }
    throw new Error('There are always more names')
  }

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

  /** Removes the content of files that were staged and are not placed. */
  async discard(all: Staged[]): Promise<void> {
    for (const { path } of all) await rm(path, { force: true }).catch(() => {})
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

  /** Whether the Result should have a file and it is not there. 3D Results from before there were files never had one. */
  async isMissing(folder: string | null, { file, kind }: Pick<Rows['results'], 'file' | 'kind'>): Promise<boolean> {
    if (!file) return kind !== '3d'
    return (await this.find(folder, file)) === null
  }
}

/** The disk may tell names apart that differ only in case or in how accents are written. Most Macs do not. */
const alike = (name: string) => name.normalize('NFC').toLowerCase()

/** "Anna.png", "Anna 2.png", "Anna 3.png" and so on. */
function* candidates(name: string, extension?: string): Generator<string> {
  const ending = extension ? `.${extension}` : ''
  yield name + ending
  for (let number = 2; ; number++) yield `${name} ${number}${ending}`
}

/** Room for a number and an extension in the 255 bytes a name may have. */
const LONGEST = 200

/** The nearest name that every disk accepts. Empty if nothing is left. */
function safeName(name: string): string {
  let short = ''
  // oxlint-disable-next-line no-control-regex
  const clean = name.normalize('NFC').replace(/\p{Surrogate}/gu, '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '')
  for (const letter of clean) {
    if (Buffer.byteLength(short + letter) > LONGEST) break
    short += letter
  }
  return short.replace(/[. ]+$/, '')
}

/** Takes a name with an empty file, unless something has it. Renaming alone would replace what is there. */
async function reserve(path: string): Promise<boolean> {
  try {
    await (await open(path, 'wx')).close()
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

/** What kind of picture it is, by its content: names can be wrong. */
async function pictureExtension(path: string): Promise<string> {
  const name = basename(path)
  const start = await startOf(path).catch((error: unknown) => {
    throw new Refusal(`"${name}" could not be read.`, { cause: error })
  })
  const text = start.toString('latin1')
  const extension =
    text.startsWith('\x89PNG\r\n\x1a\n') ? 'png'
    : text.startsWith('\xff\xd8\xff') ? 'jpg'
    : /^GIF8[79]a/.test(text) ? 'gif'
    : /^RIFF[^]{4}WEBP/.test(text) ? 'webp'
    : /^[^]{4}ftypavi[fs]/.test(text) ? 'avif'
    : text.startsWith('BM') ? 'bmp'
    : /<svg[\s>]/.test(text) ? 'svg'
    : null
  if (!extension) throw new Refusal(`"${name}" is not a picture this app can open.`)
  return extension
}

async function startOf(path: string): Promise<Buffer> {
  // Anything else, such as a pipe, might never end.
  if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('Not a file')
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(1024), 0, 1024, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

/** The name of a Project's folder, or `null` if it has had no file yet. */
export async function folderOf(sql: Transaction, projectId: string): Promise<string | null> {
  return (await sql.query<{ folder: string | null }>('SELECT folder FROM projects WHERE id = $1', [projectId])).rows[0]?.folder ?? null
}
