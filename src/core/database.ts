import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { fillNewDatabase } from './firstStart'
import { RowStore } from './rows'
import { schemaVersion, upgradeSchema } from './schema'

/** Opens the database in the data folder, creating or upgrading it if needed. */
export async function openDatabase(folder: string): Promise<PGlite> {
  await mkdir(folder, { recursive: true })
  const database = await PGlite.create(join(folder, 'database'))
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
