import type { Transaction } from '@electric-sql/pglite'
import type { Rows, Snapshot, Table } from '../shared/changes'
import { TABLES } from './tables'

/** A row as it was before the Action and as it is after it. `null` where there was or is none. */
export type RowChange = { [T in Table]: { table: T; id: string; before: Rows[T] | null; after: Rows[T] | null } }[Table]

const columnsOf = (table: Table) => TABLES[table].columns as Record<string, string>
const selected = (table: Table) =>
  Object.entries(columnsOf(table)).map(([field, column]) => `${column} AS "${field}"`).join(', ')

/**
 * Reads and writes rows inside one transaction, and remembers every row it wrote. Actions write only through it:
 * a row written past it would be missing from the Activity, from undo and from the window.
 */
export class RowStore {
  readonly #sql: Transaction
  readonly #changes = new Map<string, RowChange>()

  constructor(sql: Transaction) {
    this.#sql = sql
  }

  /** What was written, in the order the rows were first touched. */
  get changes(): RowChange[] {
    return [...this.#changes.values()]
  }

  async get<T extends Table>(table: T, id: string): Promise<Rows[T] | null> {
    const { rows } = await this.#sql.query<Rows[T]>(`SELECT ${selected(table)} FROM ${TABLES[table].name} WHERE id = $1`, [id])
    return rows[0] ?? null
  }

  async all<T extends Table>(table: T): Promise<Rows[T][]> {
    return (await this.#sql.query<Rows[T]>(`SELECT ${selected(table)} FROM ${TABLES[table].name} ORDER BY position, id`)).rows
  }

  async insert<T extends Table>(table: T, row: Rows[T]): Promise<void> {
    const columns = columnsOf(table)
    const fields = Object.keys(columns)
    await this.#sql.query(
      `INSERT INTO ${TABLES[table].name} (${fields.map((field) => columns[field]).join(', ')})
       VALUES (${fields.map((_, index) => `$${index + 1}`).join(', ')})`,
      fields.map((field) => row[field as keyof Rows[T]]),
    )
    this.#remember(table, row.id, null, row)
  }

  /** Changes a row that is known to exist. */
  async update<T extends Table>(table: T, id: string, change: Partial<Omit<Rows[T], 'id'>>): Promise<void> {
    const before = await this.#existing(table, id)
    const columns = columnsOf(table)
    const given = Object.entries(change).filter(([, value]) => value !== undefined)
    if (!given.length) return
    await this.#sql.query(
      `UPDATE ${TABLES[table].name} SET ${given.map(([field], index) => `${columns[field]} = $${index + 2}`).join(', ')} WHERE id = $1`,
      [id, ...given.map(([, value]) => value)],
    )
    this.#remember(table, id, before, { ...before, ...Object.fromEntries(given) })
  }

  /** Deletes a row that is known to exist. */
  async remove<T extends Table>(table: T, id: string): Promise<void> {
    const before = await this.#existing(table, id)
    await this.#sql.query(`DELETE FROM ${TABLES[table].name} WHERE id = $1`, [id])
    this.#remember(table, id, before, null)
  }

  async #existing<T extends Table>(table: T, id: string): Promise<Rows[T]> {
    const row = await this.get(table, id)
    if (!row) throw new Error(`There is no row ${id} in ${table}`)
    return row
  }

  #remember<T extends Table>(table: T, id: string, before: Rows[T] | null, after: Rows[T] | null): void {
    const key = `${table} ${id}`
    const earlier = this.#changes.get(key)
    this.#changes.set(key, { table, id, before: earlier ? earlier.before : before, after } as RowChange)
  }
}

export async function readSnapshot(sql: Transaction): Promise<Snapshot> {
  const rows = new RowStore(sql)
  const { revision } = (await sql.query<{ revision: number }>('SELECT revision FROM app_state')).rows[0]!
  return { revision, rows: { modelGroups: await rows.all('modelGroups') } }
}
