import { isDeepStrictEqual } from 'node:util'
import type { Transaction } from '@electric-sql/pglite'
import { withSteps, type Rows, type Snapshot, type Table } from '../shared/changes'
import { readStartedBy, readSteps } from './activity'
import { Refusal } from './refusal'
import { ALL_TABLES, TABLES } from './tables'

/** A row as it was before the Action and as it is after it. `null` where there was or is none. */
export type RowChange = { [T in Table]: { table: T; id: string; before: Rows[T] | null; after: Rows[T] | null } }[Table]

const columnsOf = (table: Table) => TABLES[table].columns as Record<string, string>
const selected = (table: Table) =>
  Object.entries(columnsOf(table)).map(([field, column]) => `${column} AS "${field}"`).join(', ')

/**
 * The fields in which two versions of a row differ. One that did not exist yet when one of them was written, as in an old entry of the
 * Activity, says nothing.
 */
export function differingFields(table: Table, before: object, after: object): string[] {
  const [old, now] = [before, after] as Record<string, unknown>[]
  return Object.keys(columnsOf(table)).filter((field) =>
    old![field] !== undefined && now![field] !== undefined && !isDeepStrictEqual(old![field], now![field]))
}
/** The same with what is in them after. */
export const changedFields = (table: Table, before: object, after: object): Record<string, unknown> =>
  Object.fromEntries(differingFields(table, before, after).map((field) => [field, (after as Record<string, unknown>)[field]]))

/** For whoever only reads. */
export type Reads = Pick<RowStore, 'get' | 'all'>

/** Reads rows out of a snapshot, as a `RowStore` reads them from the database. */
export const readsFrom = ({ rows }: Pick<Snapshot, 'rows'>): Reads => ({
  get: async (table, id) => rows[table].find((row) => row.id === id) ?? null,
  all: async (table, where = {}) => rows[table].filter((row) => Object.entries(where).every(([field, value]) => row[field as keyof typeof row] === value)),
})

/**
 * Reads and writes rows inside one transaction, and remembers every row it wrote. Actions write only through it:
 * a row written past it would be missing from the Activity, from undo and from the window.
 */
export class RowStore {
  readonly #sql: Transaction
  readonly #closed: ReadonlyMap<string, string>
  readonly #changes = new Map<string, RowChange>()

  /** `closed` are Projects in which nothing may be changed, each with the reason. */
  constructor(sql: Transaction, closed: ReadonlyMap<string, string> = new Map()) {
    this.#sql = sql
    this.#closed = closed
  }

  mayChange = (projectId: string): boolean => !this.#closed.has(projectId)

  /** What is different now, in the order the rows were first touched. */
  get changes(): RowChange[] {
    return [...this.#changes.values()].filter(({ before, after }) => !isDeepStrictEqual(before, after))
  }

  async get<T extends Table>(table: T, id: string): Promise<Rows[T] | null> {
    const { rows } = await this.#sql.query<Rows[T]>(`SELECT ${selected(table)} FROM ${TABLES[table].name} WHERE id = $1`, [id])
    return rows[0] ?? null
  }

  /** In order. `where` gives values that fields must have. */
  async all<T extends Table>(table: T, where: Partial<Rows[T]> = {}): Promise<Rows[T][]> {
    const fields = Object.keys(where)
    const conditions = fields.map((field, index) => `${columnsOf(table)[field]} = $${index + 1}`)
    return (await this.#sql.query<Rows[T]>(
      `SELECT ${selected(table)} FROM ${TABLES[table].name} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY position, id`,
      Object.values(where),
    )).rows
  }

  /** Higher than every one before it, also than those of rows that are gone. */
  async nextPosition(): Promise<number> {
    return (await this.#sql.query<{ position: number }>(`SELECT nextval('positions') AS position`)).rows[0]!.position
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

  /** Changes a row that is known to exist. Whoever has just read it gives it as `before`. Only what differs is written. */
  async update<T extends Table>(table: T, id: string, change: Partial<Omit<Rows[T], 'id'>>, before?: Rows[T]): Promise<void> {
    before ??= await this.#existing(table, id)
    const columns = columnsOf(table)
    const given = Object.entries(change).filter(([, value]) => value !== undefined)
    if (!given.length) return
    // Compared as text, because the order of keys counts in what Higgsfield says about a Model.
    const different = given.filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field as keyof Rows[T]]))
    if (different.length) {
      await this.#sql.query(
        `UPDATE ${TABLES[table].name} SET ${different.map(([field], index) => `${columns[field]} = $${index + 2}`).join(', ')} WHERE id = $1`,
        [id, ...different.map(([, value]) => value)],
      )
    }
    this.#remember(table, id, before, { ...before, ...Object.fromEntries(given) })
  }

  /** Deletes a row that is known to exist. */
  async remove<T extends Table>(table: T, id: string): Promise<void> {
    const before = await this.#existing(table, id)
    await this.#sql.query(`DELETE FROM ${TABLES[table].name} WHERE id = $1`, [id])
    this.#remember(table, id, before, null)
  }

  /** Does a change that was worked out before. In a row that stays, only what differs is written: something else may have changed the rest. */
  async write({ table, id, before, after }: RowChange): Promise<void> {
    if (!after) await this.remove(table, id)
    else if (!before) await this.insert(table, after)
    else await this.update(table, id, changedFields(table, before, after))
  }

  async #existing<T extends Table>(table: T, id: string): Promise<Rows[T]> {
    const row = await this.get(table, id)
    if (!row) throw new Error(`There is no row ${id} in ${table}`)
    return row
  }

  #remember<T extends Table>(table: T, id: string, before: Rows[T] | null, after: Rows[T] | null): void {
    const row = (after ?? before) as Rows[Table]
    const reason = this.#closed.get(table === 'projects' ? id : 'projectId' in row ? row.projectId : '')
    if (reason) throw new Refusal(reason)
    const key = `${table} ${id}`
    const earlier = this.#changes.get(key)
    this.#changes.set(key, { table, id, before: earlier ? earlier.before : before, after } as RowChange)
  }
}

export async function readSnapshot(sql: Transaction): Promise<Snapshot> {
  const rows = new RowStore(sql)
  const state = (await sql.query<{ revision: number; lastProjectId: string | null }>(
    'SELECT revision, last_project_id AS "lastProjectId" FROM app_state',
  )).rows[0]!
  const read: Partial<Record<Table, unknown>> = {}
  for (const table of ALL_TABLES) read[table] = await rows.all(table)
  let steps = withSteps({}, await readSteps(sql, null))
  for (const { id } of read.projects as Rows['projects'][]) steps = withSteps(steps, await readSteps(sql, id))
  return { ...state, rows: read as Snapshot['rows'], steps, startedBy: await readStartedBy(sql) }
}
