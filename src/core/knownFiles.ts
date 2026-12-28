import { stat } from 'node:fs/promises'
import type { Transaction } from '@electric-sql/pglite'
import { missingFile } from '../shared/board'
import type { Rows } from '../shared/changes'
import type { MediaKind } from '../shared/types'
import { FewAtOnce } from './fewAtOnce'
import { hashOf, folderOf, type Files } from './files'
import type { FilesOfOrder, Generator, KnownFile, Order } from './generator'
import { Refusal } from './refusal'
import type { RowStore } from './rows'
import { resultsIn } from './sentValues'

interface Surroundings {
  generator: Generator
  files: Files
  /** Aborted when the app quits. */
  signal: AbortSignal
  read<Result>(work: (rows: RowStore, sql: Transaction) => Promise<Result>): Promise<Result>
  write<Result>(work: (rows: RowStore, sql: Transaction) => Promise<Result>): Promise<Result>
}

/** A file on the disk that an Order needs. */
interface Needed {
  resultId: string
  path: string
  /** What the user finds it under. */
  file: string
  kind: MediaKind
  content: string
}

/** In place of the content of a file that is still to come. */
const NOT_KNOWN = ''

/** In place of the workspace of an id that Higgsfield does not know any more. */
const FORGOTTEN = 'forgotten'

/**
 * Under which ids Higgsfield knows the files of the user: that of an upload, or for what it generated that of the Job.
 *
 * They are remembered by what is in the file. So one that is in several Results or Projects is uploaded once, also when it is
 * imported again, and one that another program changed is a new file. They are also remembered by the workspace that paid then,
 * because an id belongs to an account: after signing in as somebody else, or choosing another workspace, files are uploaded
 * again, which is free, and the ids from before are used again when the user comes back. Nobody has seen what Higgsfield makes of an
 * id from elsewhere, and finding out could cost Credits.
 */
export class KnownFiles {
  readonly #around: Surroundings
  /** Those that need the same file at the same moment wait for one upload. */
  readonly #uploads = new FewAtOnce<KnownFile>()

  constructor(surroundings: Surroundings) {
    this.#around = surroundings
  }

  /**
   * Everything an Order needs, by the ids of the Results, and the workspace whose ids they are: `null` if it needs none. Uploads what Higgsfield does not have, so call this only for a Run that
   * was started. Before that, `begin` is called; if it gives false, nothing is uploaded and this gives `null`. A 3D model that it does not
   * have is refused.
   */
  async bring(order: Order, begin: () => Promise<boolean>): Promise<{ files: FilesOfOrder; workspace: string | null } | null> {
    const needed = await this.#needed(order)
    if (!needed.length) return { files: new Map(), workspace: null }
    const workspace = await this.#workspace()
    const known = await this.#find(workspace, needed)
    const missing = needed.filter(({ resultId }) => !known.has(resultId))
    const lost = missing.find(({ kind }) => kind === '3d')
    if (lost) {
      throw new Refusal(`"${lost.file}" is not on Higgsfield as it is here, and its CLI cannot upload 3D models. Use one that was generated in this workspace.`)
    }
    await Promise.all(needed.map(async ({ resultId, file, kind }) => {
      if (kind === '3d') known.set(resultId, await this.#withAddress(known.get(resultId)!, file))
    }))
    if (!missing.length) return { files: known, workspace }
    if (!(await begin())) return null
    await Promise.all(missing.map(async (each) => {
      known.set(each.resultId, await this.#uploads.ask(`${workspace} ${each.content}`, () => this.#upload(workspace, each)))
    }))
    return { files: known, workspace }
  }

  /** The same without uploading anything. `null` if Higgsfield does not have all of them, or that cannot be told. Never rejects. */
  async known(order: Order): Promise<FilesOfOrder | null> {
    try {
      const needed = await this.#needed(order)
      const known = await this.#find(await this.#workspace(), needed)
      return needed.every(({ resultId }) => known.has(resultId)) ? known : null
    } catch {
      return null
    }
  }

  /** The workspace that pays now, or `null` if that cannot be told. Never rejects. */
  workspace = (): Promise<string | null> => this.#workspace().catch(() => null)

  /** Saves which workspace a Job was sent from, whose file goes by its id once it is there. */
  rememberJob = (sql: Transaction, workspace: string, id: string): Promise<void> => this.remember(sql, workspace, NOT_KNOWN, { id, uploaded: false })

  /**
   * The workspace a Job was sent from, or `null` if that cannot be told. For one that an earlier version sent, or that the user recognised as
   * an unclear one, it is the one that pays now. Never rejects.
   */
  async workspaceOf(id: string): Promise<string | null> {
    const kept = await this.#around.read((_, sql) => sql.query<{ workspace: string }>('SELECT workspace FROM known_files WHERE id = $1', [id])).catch(() => null)
    return kept?.rows[0]?.workspace ?? this.workspace()
  }

  /** Saves under which id Higgsfield knows this content. */
  async remember(sql: Transaction, workspace: string, content: string, { id, uploaded }: KnownFile): Promise<void> {
    await sql.query(
      `INSERT INTO known_files (id, uploaded, workspace, content) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET uploaded = $2, workspace = $3, content = $4`,
      [id, uploaded, workspace, content],
    )
  }

  /**
   * For when Higgsfield does not know them any more. They are never sent again, but `sentAs` still finds them. Not for 3D models: their
   * addresses are asked for anew, and they cannot be uploaded.
   */
  async forget(sql: Transaction, files: FilesOfOrder): Promise<void> {
    const ids = [...files.values()].flatMap(({ id, address }) => (address === undefined ? id : []))
    await sql.query('UPDATE known_files SET workspace = $2 WHERE id = ANY($1)', [ids, FORGOTTEN])
  }

  /**
   * For each file of an Order that was sent at this time, every id it may have been sent under, whoever paid. None for one that was
   * changed since or is gone: nobody can tell any more what it was. Nor for a 3D model, which was sent as an address.
   */
  async sentAs({ settings }: Pick<Order, 'settings'>, at: number): Promise<string[][]> {
    return Promise.all((await this.#results(settings)).map(async ({ resultId, result, folder }) => {
      if (result?.kind === '3d') return []
      const file = await this.#onDisk(resultId, result, folder).catch(() => null)
      const changedAt = file && (await stat(file.path).catch(() => null))?.ctimeMs
      if (!changedAt || changedAt > at) return []
      const { rows } = await this.#around.read((_, sql) => sql.query<{ id: string }>('SELECT id FROM known_files WHERE content = $1', [file.content]))
      return rows.map(({ id }) => id)
    }))
  }

  async #withAddress(known: KnownFile, file: string): Promise<KnownFile> {
    const { addressOf } = this.#around.generator
    if (!addressOf) return known
    const address = await addressOf(known.id, file).catch((error: unknown) => {
      throw new Refusal(`Higgsfield did not say where "${file}" is.${error instanceof Refusal ? ` ${error.message}` : ''}`, { cause: error })
    })
    return { ...known, address }
  }

  #workspace = async (): Promise<string> => (await this.#around.generator.workspace?.()) ?? ''

  async #results(settings: Order['settings']): Promise<{ resultId: string; result: Rows['results'] | null; folder: string | null }[]> {
    const ids = this.#around.generator.upload ? resultsIn(settings) : []
    if (!ids.length) return []
    return this.#around.read((rows, sql) => Promise.all(ids.map(async (id) => {
      const result = await rows.get('results', id)
      return { resultId: id, result, folder: result && (await folderOf(sql, result.projectId)) }
    })))
  }

  async #needed({ settings }: Order): Promise<Needed[]> {
    return Promise.all((await this.#results(settings)).map(({ resultId, result, folder }) => this.#onDisk(resultId, result, folder)))
  }

  async #onDisk(resultId: string, result: Rows['results'] | null, folder: string | null): Promise<Needed> {
    // Undo can take away what a waiting Job was to be made from.
    if (!result) throw new Refusal('Something it was to be made from is no longer in the Project.')
    // Of several files, such as those of a 3D model, it is the one that names the others.
    const file = result.file ?? result.name
    const path = await this.#around.files.find(folder, result.file)
    if (!path) throw new Refusal(missingFile(file))
    const content = await hashOf(path).catch((error: unknown) => {
      throw new Refusal(`"${file}" could not be read.`, { cause: error })
    })
    return { resultId, path, file, kind: result.kind, content }
  }

  async #find(workspace: string, needed: Pick<Needed, 'resultId' | 'content'>[]): Promise<Map<string, KnownFile>> {
    // What Higgsfield made goes by the id of its Job, also if the same was uploaded once.
    const { rows } = await this.#around.read((_, sql) => sql.query<KnownFile & { content: string }>(
      `SELECT DISTINCT ON (content) content, id, uploaded FROM known_files
       WHERE workspace = $1 AND content = ANY($2) ORDER BY content, uploaded, id`,
      [workspace, needed.map(({ content }) => content)],
    ))
    const known = new Map(rows.map(({ content, id, uploaded }) => [content, { id, uploaded }]))
    return new Map(needed.flatMap(({ resultId, content }) => {
      const file = known.get(content)
      return file ? [[resultId, file] as const] : []
    }))
  }

  async #upload(workspace: string, needed: Needed): Promise<KnownFile> {
    const { generator, signal, write } = this.#around
    signal.throwIfAborted()
    // Somebody else may have uploaded it since it was looked for.
    const known = (await this.#find(workspace, [needed])).get(needed.resultId)
    if (known) return known
    const { id } = await generator.upload!(needed.path, signal).catch((error: unknown) => {
      if (signal.aborted) throw error
      const reason = error instanceof Refusal ? ` ${error.message}` : ''
      throw new Refusal(`"${needed.file}" could not be uploaded to Higgsfield.${reason}`, { cause: error })
    })
    const file = { id, uploaded: true }
    await write((_, sql) => this.remember(sql, workspace, needed.content, file))
    return file
  }
}
