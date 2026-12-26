import type { Transaction } from '@electric-sql/pglite'
import type { Actor } from '../shared/changes'
import type { RowChange } from './rows'

/**
 * One entry of the Activity: what was done, by whom, and the affected rows before and after. Actions sent as one make
 * one entry.
 */
export interface ActivityEntry {
  id: number
  /** `null` for a change to Model groups, which no Project owns. */
  projectId: string | null
  at: number
  actor: Actor
  /** The names of the Actions, or `RECEIVE_RESULT`. */
  actions: string[]
  /** What undo would name, such as "delete Anna". */
  summary: string
  changes: RowChange[]
}

/** Stands in the Activity for a Result that arrived, or for the end of its Run. Nobody can ask for it as an Action. */
export const RECEIVE_RESULT = 'receive_result'

export async function writeActivity(sql: Transaction, entry: Omit<ActivityEntry, 'id'>): Promise<void> {
  await sql.query('INSERT INTO activity (project_id, at, actor, actions, summary, changes) VALUES ($1, $2, $3, $4, $5, $6)', [
    entry.projectId, new Date(entry.at), entry.actor, entry.actions, entry.summary, entry.changes,
  ])
}

/** Newest first. */
export async function readActivity(sql: Transaction, limit: number): Promise<ActivityEntry[]> {
  const { rows } = await sql.query<Omit<ActivityEntry, 'at'> & { at: Date }>(
    'SELECT id, project_id AS "projectId", at, actor, actions, summary, changes FROM activity ORDER BY id DESC LIMIT $1', [limit],
  )
  return rows.map((row) => ({ ...row, at: row.at.getTime() }))
}
