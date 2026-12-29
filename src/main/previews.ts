import { createHash } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import type { Core } from '../core'
import { freeSpaceOf, isAlmostFull } from '../core/diskSpace'
import { PREVIEW_KEEP, PREVIEW_LOOK, type KeptPreview } from '../shared/connection'
import { noteError } from '../shared/errorNotes'

/** Raise it when the window makes them differently, so that the older ones are made again. */
const FORM = 2
const DAY = 24 * 60 * 60 * 1000
/** Those of deleted Projects are never asked for again. */
const UNUSED = 30 * DAY
const LARGEST = 4 * 1024 * 1024

/**
 * Lets the window keep what it worked out from the file of a Result to show it, such as the still picture of a video. This only keeps it,
 * so that it is made once, and does not know what is in it. It lies in the app's own `folder` and not in the Project's, is in no
 * export or backup, and may be deleted at any time. The window names a Result, never a path. Gives the path of what is kept for one
 * whose file has or had this version: it is shown until another one is made.
 */
export function connectPreviews(opening: Promise<Core>, folder: string): (resultId: string, version: string) => Promise<string | null> {
  const placeOf = (file: string, version: string) =>
    join(folder, createHash('sha256').update(JSON.stringify([FORM, file, ...version.split(' ').map(Number)])).digest('hex'))
  /** The user may change a file in another program, and then it needs another preview. `null` if there is no file. */
  async function placeFor(id: unknown): Promise<{ version: string; place: string } | null> {
    const file = await (await opening).fileOf(String(id))
    const found = file === null ? null : await stat(file).catch(() => null)
    if (!found) return null
    const version = `${found.size} ${found.mtimeMs}`
    return { version, place: placeOf(file!, version) }
  }
  const failed = (error: unknown) => { noteError('A preview was not kept', error) }

  ipcMain.handle(PREVIEW_LOOK, async (_event, id: unknown): Promise<KeptPreview | null> => {
    const found = await placeFor(id)
    if (!found) return null
    const kept = await stat(found.place).catch(() => null)
    if (kept && Date.now() - kept.mtimeMs > DAY) await utimes(found.place, new Date(), new Date()).catch(failed)
    return { version: found.version, size: kept?.size ?? null }
  })

  async function keep(id: unknown, content: Uint8Array): Promise<boolean> {
    await mkdir(folder, { recursive: true })
    // The database needs what is left.
    if (isAlmostFull(await freeSpaceOf(folder))) return false
    const place = (await placeFor(id))?.place
    if (!place) return false
    const unfinished = `${place}.${crypto.randomUUID()}`
    await writeFile(unfinished, content)
    await rename(unfinished, place)
    return true
  }
  ipcMain.handle(PREVIEW_KEEP, async (_event, id: unknown, content: unknown): Promise<boolean> =>
    content instanceof Uint8Array && content.length <= LARGEST && Boolean(await keep(id, content).catch(failed)))

  async function removeUnused(): Promise<void> {
    for (const name of await readdir(folder).catch(() => [])) {
      const place = join(folder, name)
      if (Date.now() - (await stat(place)).mtimeMs > UNUSED) await rm(place)
    }
  }
  removeUnused().catch(failed)
  return async (id, version) => {
    const file = await (await opening).fileOf(id)
    return file === null ? null : placeOf(file, version)
  }
}
