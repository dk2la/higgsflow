import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { fillNewDatabase } from './firstStart'
import { RowStore } from './rows'
import { schemaVersion, upgradeSchema } from './schema'

const isMissing = (path: string) =>
  stat(path).then(() => false, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return true
    throw error
  })

/**
 * Opens the database in the data folder, creating or upgrading it if needed, whatever a crash left there.
 * The caller has made sure that nobody else has the folder open.
 */
export async function openDatabase(folder: string): Promise<PGlite> {
  await mkdir(folder, { recursive: true })
  const path = join(folder, 'database')
  if (await isMissing(path)) await createDatabase(path)
  return openAt(path)
}

/** The database gets its name only when it is complete, so a crash cannot leave half of one under it. */
async function createDatabase(path: string): Promise<void> {
  const unfinished = `${path}.new`
  await rm(unfinished, { recursive: true, force: true })
  await (await openAt(unfinished)).close()
  await rename(unfinished, path)
}

/** PGlite also makes a new database here if there is none. */
async function openAt(path: string): Promise<PGlite> {
  // PGlite never removes its lock file, and refuses to open when a crash left it empty.
  await rm(join(path, 'postmaster.pid'), { force: true })
  const database = await PGlite.create(path)
  try {
    await database.transaction(async (sql) => {
      const version = await schemaVersion(sql)
      await upgradeSchema(sql, version)
      if (version === 0) await fillNewDatabase(new RowStore(sql), sql)
    })
  } catch (error) {
    await database.close()
    throw error
  }
  return database
}
