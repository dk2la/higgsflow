import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { Actor, Change, Rows, Table, WrittenRow } from '../shared/changes'
import { writeActivity } from './activity'
import { needSpace } from './diskSpace'
import { Refusal } from './refusal'
import { RowStore, type RowChange } from './rows'

export interface Surroundings {
  database: PGlite
  now: () => number
  /** In bytes, on the disk that holds the database. */
  freeSpace: () => Promise<number>
}

/** What the Activity says about a change: the names of the Actions and the sentence for undo. */
export interface Entry {
  actions: string[]
  summary: string
}

/**
 * Saves everything `work` writes, with one Activity entry and one new revision, or nothing at all. Work that changes
 * nothing leaves no entry. Without an actor the change is not in the Activity.
 */
export async function save<Result>(
  { database, now, freeSpace }: Surroundings, actor: Actor | null,
  work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: Result }>,
): Promise<{ change: Change; result: Result }> {
  needSpace(await freeSpace())
  return database.transaction(async (sql) => {
    const rows = new RowStore(sql)
    const { result, ...entry } = await work(rows, sql)
    const { changes } = rows
    if (changes.length && actor) {
      await writeActivity(sql, { ...entry, projectId: projectOf(changes), at: now(), actor, changes })
    }
    const { revision } = (await sql.query<{ revision: number }>(
      changes.length ? 'UPDATE app_state SET revision = revision + 1 RETURNING revision' : 'SELECT revision FROM app_state',
    )).rows[0]!
    const written = changes.map(({ table, id, after }) => ({ table, id, row: after }) as WrittenRow)
    return { change: { revision, actor, written }, result }
  })
}

/** The one Project the changes belong to, or `null` for Model groups. Undo goes through one Project at a time. */
function projectOf(changes: RowChange[]): string | null {
  const projects = new Set(changes.map(({ table, id, before, after }) => {
    if (table === 'projects') return id
    const row = (after ?? before) as Rows[Table]
    return 'projectId' in row ? row.projectId : null
  }))
  if (projects.size > 1) throw new Refusal('Actions sent as one must all change the same Project, or all change Model groups.')
  return [...projects][0] ?? null
}
