import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { noteError } from '../shared/errorNotes'
import { tidyAfterOpening } from './afterOpening'
import { NoRoom, stamp, type Backups } from './backups'
import { fillNewDatabase } from './firstStart'
import { Refusal } from './refusal'
import { takeWaiting } from './restart'
import { readSnapshot, RowStore } from './rows'
import { LATEST_VERSION, schemaVersion, upgradeSchema } from './schema'

const isMissing = (path: string) =>
  stat(path).then(() => false, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return true
    throw error
  })

/** Upgrading the schema failed and was taken back as a whole. */
export class UpgradeFailed extends Error {}

/** A backup being tried. */
const trialIn = (folder: string) => join(folder, 'database.trial')
/** A backup that opens and that the user agreed to, on its way to become the database. */
const restoredIn = (folder: string) => join(folder, 'database.restored')
const databaseIn = (folder: string) => join(folder, 'database')

/**
 * Opens the database in the data folder, creating or upgrading it if needed, whatever a crash left there. It makes a
 * backup before an upgrade. The caller has made sure that nobody else has the folder open.
 */
export async function openDatabase(folder: string, backups: Backups, now: () => number): Promise<{ database: PGlite; backedUp: boolean }> {
  await mkdir(folder, { recursive: true })
  // First of all, so that they are not sent from another database if this one does not open.
  const waited = await takeWaiting(folder, now())
  const path = databaseIn(folder)
  if (await isMissing(path)) {
    if (!(await isMissing(restoredIn(folder)))) await rename(restoredIn(folder), path)
    else if ((await backups.list()).length) throw new Error('The database is gone, but there are backups of it')
    else await createDatabase(path)
  }
  for (const leftover of [trialIn(folder), restoredIn(folder)]) await rm(leftover, { recursive: true, force: true })

  let backup: number | undefined
  try {
    const database = await openAt(path, async () => { backup = await backups.make(now(), { beforeUpgrade: true }) }, waited)
    return { database, backedUp: backup !== undefined }
  } catch (error) {
    // The data is as it was, and a copy from every failed start would push out the older backups.
    if (backup !== undefined && error instanceof UpgradeFailed) {
      await backups.remove(backup).catch((problem: unknown) => noteError('A backup was not removed', problem))
    }
    throw error
  }
}

/**
 * Makes sure that everything saved so far is on the disk itself. PGlite leaves that to the system, which may take half a minute: a
 * crash of the app takes nothing back, but a power cut could. Everything saved is in the log first, so the log is enough.
 */
export async function flushToDisk(folder: string): Promise<void> {
  const log = join(databaseIn(folder), 'pg_wal')
  const files = (await readdir(log, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => join(log, name))
  // The folder comes last. It knows the names of the files.
  for (const path of [...files, log]) {
    const file = await open(path).catch((error: NodeJS.ErrnoException) => {
      // The database removes and renames files of its log at any time.
      if (error.code === 'ENOENT') return null
      throw error
    })
    try {
      await file?.sync()
    } finally {
      await file?.close()
    }
  }
}

/** The database gets its name only when it is complete, so a crash cannot leave half of one under it. */
async function createDatabase(path: string): Promise<void> {
  const unfinished = `${path}.new`
  await rm(unfinished, { recursive: true, force: true })
  const database = await PGlite.create(unfinished)
  try {
    await database.transaction(async (sql) => {
      await upgradeSchema(sql, 0)
      await fillNewDatabase(new RowStore(sql), sql)
    })
  } finally {
    await database.close()
  }
  await rename(unfinished, path)
}

/**
 * Opens a database that is there, and makes sure that everything the window needs can be read. Of the Jobs that wait, only those that
 * `waited` for a restart still do so afterwards.
 */
async function openAt(path: string, beforeUpgrade: () => Promise<void>, waited?: ReadonlySet<string>): Promise<PGlite> {
  // Without this file PGlite would write a new, empty database over what is left of this one.
  if (await isMissing(join(path, 'PG_VERSION'))) throw new Error('The database is there only in part')
  // PGlite never removes its lock file, and refuses to open when a crash left it empty.
  await rm(join(path, 'postmaster.pid'), { force: true })
  const database = await PGlite.create(path)
  try {
    const version = await database.transaction(schemaVersion)
    if (version === 0) throw new Error('The database is empty')
    if (version < LATEST_VERSION) await beforeUpgrade()
    await database.transaction((sql) => upgradeSchema(sql, version)).catch((error: unknown) => {
      throw error instanceof Refusal ? error : new UpgradeFailed('The schema was not upgraded', { cause: error })
    })
    await tidyAfterOpening(database, waited)
    await database.transaction(readSnapshot)
  } catch (error) {
    // What went wrong first is what matters.
    await database.close().catch(() => {})
    throw error
  }
  return database
}

/** Opens a copy of the backup, which is upgraded if needed and left closed. Rejects if that does not work. */
async function tryOut(folder: string, backups: Backups, at: number): Promise<void> {
  await backups.copyTo(at, trialIn(folder))
  const database = await openAt(trialIn(folder), async () => {})
  try {
    // Time has passed since: a deletion that was under way then may not be finished or cleaned up after now.
    await database.query('DELETE FROM deletions')
  } finally {
    await database.close()
  }
}

/** The time of the newest backup that opens. */
export async function newestThatOpens(folder: string, backups: Backups): Promise<number | null> {
  try {
    for (const at of await backups.list()) {
      try {
        await tryOut(folder, backups, at)
        return at
      } catch (error) {
        if (error instanceof NoRoom) throw error
        noteError('A backup does not open', error, { madeAt: new Date(at) })
      }
    }
    return null
  } finally {
    await rm(trialIn(folder), { recursive: true, force: true })
  }
}

/** Puts the damaged database aside and a backup in its place. A crash leaves either the one or the other, or `openDatabase` finishes it. */
export async function restore(folder: string, backups: Backups, at: number, now: number): Promise<void> {
  const [path, trial, restored] = [databaseIn(folder), trialIn(folder), restoredIn(folder)]
  try {
    await tryOut(folder, backups, at)
  } catch (error) {
    await rm(trial, { recursive: true, force: true })
    throw error
  }
  await rm(restored, { recursive: true, force: true })
  await rename(trial, restored)
  if (!(await isMissing(path))) {
    let time = now
    while (!(await isMissing(`${path}.damaged-${stamp(time)}`))) time++
    await rename(path, `${path}.damaged-${stamp(time)}`)
  }
  await rename(restored, path)
}
