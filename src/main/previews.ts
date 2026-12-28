import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import type { Core } from '../core'
import { freeSpaceOf, isAlmostFull } from '../core/diskSpace'
import { PREVIEW_KEEP, PREVIEW_READ, type KeptPreview } from '../shared/connection'
import { noteError } from '../shared/errorNotes'

/** Raise it when the window makes them differently, so that the older ones are made again. */
const FORM = 2
const DAY = 24 * 60 * 60 * 1000
/** Those of deleted Projects are never asked for again. */
const UNUSED = 30 * DAY
const LARGEST = 4 * 1024 * 1024

/**
 * What the window worked out from the file of a Result to show it, such as the still picture of a video. This only keeps it, so
 * that it is made once, and does not know what is in it. It lies in the app's own folder and not in the Project's, is in no
 * export or backup, and may be deleted at any time.
 */
class Previews {
  readonly #folder: string

  constructor(folder: string) {
    this.#folder = folder
  }

  /** The user may change a file in another program, and then it needs another preview. */
  async #placeFor(file: string): Promise<{ version: string; place: string }> {
    const { size, mtimeMs } = await stat(file)
    return {
      version: `${size} ${mtimeMs}`,
      place: join(this.#folder, createHash('sha256').update(JSON.stringify([FORM, file, size, mtimeMs])).digest('hex')),
    }
  }

  /** `null` if the file is not there. */
  async read(file: string): Promise<KeptPreview | null> {
    const found = await this.#placeFor(file).catch(() => null)
    if (!found) return null
    const { version, place } = found
    try {
      const content = await readFile(place)
      if (Date.now() - (await stat(place)).mtimeMs > DAY) await utimes(place, new Date(), new Date())
      return { version, content }
    } catch {
      return { version, content: null }
    }
  }

  async keep(file: string, content: Uint8Array): Promise<void> {
    await mkdir(this.#folder, { recursive: true })
    // The database needs what is left.
    if (isAlmostFull(await freeSpaceOf(this.#folder))) return
    const { place } = await this.#placeFor(file)
    const unfinished = `${place}.${crypto.randomUUID()}`
    await writeFile(unfinished, content)
    await rename(unfinished, place)
  }

  async removeUnused(): Promise<void> {
    for (const name of await readdir(this.#folder).catch(() => [])) {
      const place = join(this.#folder, name)
      if (Date.now() - (await stat(place)).mtimeMs > UNUSED) await rm(place)
    }
  }
}

/** Lets the window keep previews and get them back. It names a Result, never a path. */
export function connectPreviews(opening: Promise<Core>, folder: string): void {
  const previews = new Previews(folder)
  const failed = (error: unknown) => { noteError('A preview was not kept', error) }
  previews.removeUnused().catch(failed)
  const fileOf = async (id: unknown) => (await opening).fileOf(String(id))
  ipcMain.handle(PREVIEW_READ, async (_event, id: unknown) => {
    const file = await fileOf(id)
    return file && previews.read(file)
  })
  ipcMain.handle(PREVIEW_KEEP, async (_event, id: unknown, content: unknown) => {
    const file = await fileOf(id)
    if (file && content instanceof Uint8Array && content.length <= LARGEST) await previews.keep(file, content).catch(failed)
  })
}
