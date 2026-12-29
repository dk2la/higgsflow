import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { Rows } from '../shared/changes'
import type { ActivityEntry } from './activity'
import type { Files } from './files'

/**
 * Pictures were data URLs in the database before they were files. Those that are still there become files when the data is
 * opened. The example of a new database takes the same path, because no file may be written for a database that a crash can undo.
 */
export async function addToMove(sql: Transaction, resultId: string, src: string): Promise<void> {
  const id = crypto.randomUUID()
  await sql.query('INSERT INTO pictures (id, src) VALUES ($1, $2)', [id, src])
  await sql.query('UPDATE results SET picture_id = $2 WHERE id = $1', [resultId, id])
}

type Owner = Pick<Rows['results'], 'projectId' | 'kind' | 'name'>

/**
 * Each picture is saved by itself, so a crash loses none, and the next start goes on with the rest. No Change tells of it: `begins` is
 * called before the first one.
 */
export async function movePictures(database: PGlite, files: Files, begins: () => void): Promise<void> {
  const { rows } = await database.query<{ id: string }>('SELECT pictures.id FROM pictures LEFT JOIN results ON picture_id = pictures.id GROUP BY pictures.id ORDER BY min(position)')
  if (rows.length) begins()
  for (const { id } of rows) {
    const owner = await database.transaction((sql) => ownerOf(sql, id))
    if (!owner) continue // Never shown to anybody. Kept, because it does no harm.
    const { src } = (await database.query<{ src: string }>('SELECT src FROM pictures WHERE id = $1', [id])).rows[0]!
    // By itself, so that a crash after the folder was made does not lead to a second one.
    await database.transaction((sql) => files.chooseFolder(sql, owner.projectId))
    const staged = await files.stageDataUrl(src)
    try {
      await database.transaction(async (sql) => {
        const { file } = await files.place(sql, staged, owner.projectId, owner, true)
        await sql.query('UPDATE results SET file = $2, picture_id = NULL WHERE picture_id = $1', [id, file])
        // Undo puts back rows from the Activity, so they have to name the file too.
        await sql.query(
          'UPDATE activity SET changes = replace(changes::text, $1, $2)::jsonb WHERE strpos(changes::text, $1) > 0',
          [inActivity(id), `"file": ${JSON.stringify(file)}`],
        )
        await sql.query('DELETE FROM pictures WHERE id = $1', [id])
      })
    } finally {
      await files.discard([staged])
    }
  }
}

/** How a picture is written in the changes of an entry. */
const inActivity = (id: string) => `"pictureId": ${JSON.stringify(id)}`

/** The Result a picture belongs to, which may be one that only undo can bring back. */
async function ownerOf(sql: Transaction, id: string): Promise<Owner | null> {
  // The Node's name, as for new files. Pictures in a Port have none.
  const { rows: [owner] } = await sql.query<Owner>(
    `SELECT results.project_id AS "projectId", results.kind, coalesce(nodes.name, results.name) AS name
     FROM results LEFT JOIN nodes ON nodes.id = node_id WHERE picture_id = $1 ORDER BY results.position LIMIT 1`, [id],
  )
  if (owner) return owner
  const { rows: entries } = await sql.query<Pick<ActivityEntry, 'changes'>>(
    `SELECT changes FROM activity JOIN projects ON projects.id = project_id
     WHERE strpos(changes::text, $1) > 0 ORDER BY activity.id LIMIT 1`, [inActivity(id)],
  )
  for (const { before, after } of entries.flatMap(({ changes }) => changes)) {
    const row = after ?? before
    if (row && 'pictureId' in row && row.pictureId === id) return row as unknown as Owner
  }
  return null
}
