import type { ModelGroup } from './types'

/** Who did an Action. */
export type Actor = { kind: 'user' } | { kind: 'agent'; name: string }

/** What the database holds, by table. The window's copy has the same shape. */
export interface Rows {
  /** `position` keeps the order in which the user sees them. */
  modelGroups: ModelGroup & { position: number }
}
export type Table = keyof Rows

/** A row that was written, or `null` in place of one that was deleted. */
export type WrittenRow = { [T in Table]: { table: T; id: string; row: Rows[T] | null } }[Table]

/** What one accepted Action, or several sent as one, did. */
export interface Change {
  /** One higher than that of the change before it. */
  revision: number
  actor: Actor
  written: WrittenRow[]
}

export interface Snapshot {
  revision: number
  rows: { [T in Table]: Rows[T][] }
}

/** What became of an Action. A refusal or a failure to save changes nothing, and `reason` is a sentence for the user. */
export type Outcome = { ok: true; change: Change; result?: unknown } | { ok: false; reason: string }

/** The snapshot after the change, or `null` if a change before it was missed and a new snapshot is needed. */
export function applyChange(snapshot: Snapshot, change: Change): Snapshot | null {
  if (change.revision <= snapshot.revision) return snapshot
  if (change.revision !== snapshot.revision + 1) return null
  const rows = { ...snapshot.rows }
  for (const written of change.written) writeRow(rows, written)
  return { revision: change.revision, rows }
}

function writeRow<T extends Table>(rows: Snapshot['rows'], { table, id, row }: { table: T; id: string; row: Rows[T] | null }): void {
  const others: Rows[T][] = rows[table].filter((each) => each.id !== id)
  rows[table] = (row ? [...others, row].sort(inOrder) : others) as Snapshot['rows'][T]
}

/** The same order as the core reads them in. */
const inOrder = (a: Rows[Table], b: Rows[Table]) => a.position - b.position || (a.id < b.id ? -1 : 1)
