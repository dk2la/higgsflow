import type { Transaction } from '@electric-sql/pglite'
import type { Actor } from '../shared/changes'
import type { RowChange } from './rows'

/** One entry of the Activity: what was done, by whom, and the affected rows before and after. */
export interface ActivityEntry {
  id: number
  at: number
  actor: Actor
  action: string
  /** What undo would name, such as "delete Anna". */
  summary: string
  changes: RowChange[]
}

export async function writeActivity(sql: Transaction, entry: Omit<ActivityEntry, 'id'>): Promise<void> {
  await sql.query('INSERT INTO activity (at, actor, action, summary, changes) VALUES ($1, $2, $3, $4, $5)', [
    new Date(entry.at), entry.actor, entry.action, entry.summary, entry.changes,
  ])
}

/** Newest first. */
export async function readActivity(sql: Transaction, limit: number): Promise<ActivityEntry[]> {
  const { rows } = await sql.query<Omit<ActivityEntry, 'at'> & { at: Date }>(
    'SELECT id, at, actor, action, summary, changes FROM activity ORDER BY id DESC LIMIT $1', [limit],
  )
  return rows.map((row) => ({ ...row, at: row.at.getTime() }))
}
