import type { Transaction } from '@electric-sql/pglite'

/**
 * Pictures as data URLs, until they become files (#82). Kept apart from the rows, so that the Activity does not hold a
 * copy of a picture for every change to its Result. Never deleted: undo and redo may need one again.
 */
export class Pictures {
  readonly #sql: Transaction

  constructor(sql: Transaction) {
    this.#sql = sql
  }

  /** Returns its id. */
  async add(src: string): Promise<string> {
    const id = crypto.randomUUID()
    await this.#sql.query('INSERT INTO pictures (id, src) VALUES ($1, $2)', [id, src])
    return id
  }

  async get(id: string): Promise<string | null> {
    return (await this.#sql.query<{ src: string }>('SELECT src FROM pictures WHERE id = $1', [id])).rows[0]?.src ?? null
  }
}
