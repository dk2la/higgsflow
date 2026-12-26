import type { PGlite } from '@electric-sql/pglite'
import type { Actor, Outcome, WrittenRow } from '../shared/changes'
import { findAction } from './actions'
import { checkInput } from './actions/action'
import { writeActivity } from './activity'
import { needSpace } from './diskSpace'
import { notSaved, Refusal } from './refusal'
import { RowStore } from './rows'

interface Surroundings {
  database: PGlite
  now: () => number
  /** In bytes, on the disk that holds the database. */
  freeSpace: () => Promise<number>
}

/** Does an Action completely, with its Activity entry and a new revision, or not at all. */
export async function runAction(
  { database, now, freeSpace }: Surroundings, actor: Actor, name: string, input: unknown,
): Promise<Outcome> {
  try {
    const action = findAction(name)
    const checked = checkInput(action, input)
    needSpace(await freeSpace())
    return await database.transaction(async (sql): Promise<Outcome> => {
      const rows = new RowStore(sql)
      const { summary, result } = await action.run({ input: checked, rows })
      await writeActivity(sql, { at: now(), actor, action: name, summary, changes: rows.changes })
      const { revision } = (await sql.query<{ revision: number }>(
        'UPDATE app_state SET revision = revision + 1 RETURNING revision',
      )).rows[0]!
      const written = rows.changes.map(({ table, id, after }) => ({ table, id, row: after }) as WrittenRow)
      return { ok: true, change: { revision, actor, written }, result }
    })
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message }
    console.error(`The Action "${name}" was not saved`, error)
    return { ok: false, reason: notSaved(error) }
  }
}
