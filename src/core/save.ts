import { isDeepStrictEqual } from 'node:util'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { Actor, Change, Rows, Table, WrittenRow } from '../shared/changes'
import { endRedo, isInActivity, isLeftByUndo, joinEntry, newestEntry, nodesOf, readSteps, writeActivity, type ActivityEntry } from './activity'
import { needSpace } from './diskSpace'
import { Refusal } from './refusal'
import { RowStore, type RowChange } from './rows'

export interface Surroundings {
  database: PGlite
  now: () => number
  /** In bytes, on the disk that holds the database. */
  freeSpace: () => Promise<number>
  /** The Projects that are deleted except for the last step, each with why nothing in it can be changed. */
  halfDeleted: ReadonlyMap<string, string>
}

/** What the Activity says about a change: the names of the Actions and the sentence for undo. */
export interface Entry {
  actions: string[]
  summary: string
  /** Left out for what undo passes over, such as a Result that arrives. */
  undoable?: boolean
  /** See `Done` in actions/action.ts. */
  field?: string | undefined
}

/** How long after a change of a field another change of it still belongs to the same one. Longer than a thought. */
const SAME_CHANGE_MS = 60_000

/**
 * Saves everything `work` writes, with one Activity entry and one new revision, or nothing at all. Work that changes
 * nothing leaves no entry. Without an actor the change is not in the Activity. Gives the id of the `entry` it made or was added to.
 */
export async function save<Result>(
  surroundings: Surroundings, actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: Result }>,
): Promise<{ change: Change; result: Result; entry: number | undefined }> {
  let id: number | undefined
  const saved = await transact(surroundings, actor, async (rows, sql) => {
    const { result, ...entry } = await work(rows, sql)
    return {
      result,
      async record(all) {
        const changes = all.filter(isInActivity)
        if (!actor || !changes.length) return undefined
        const projectId = projectOf(changes)
        const undoable = entry.undoable === true && !changes.every(isLeftByUndo)
        id = await recordEntry(sql, { ...entry, undoable, field: entry.field ?? null, projectId, at: surroundings.now(), actor, changes })
        return undoable ? projectId : undefined
      },
    }
  })
  return { ...saved, entry: id }
}

/** Writes a new entry, or adds it to the one before when the user is still typing in the same field. Returns its id, if there is one now. */
async function recordEntry(sql: Transaction, entry: Omit<ActivityEntry, 'id' | 'state' | 'turns'>): Promise<number | undefined> {
  const before = entry.field === null ? null : await newestEntry(sql, entry.projectId)
  // One that was undone and redone stays as it is, because it says who did that.
  const goesOn = before?.state === 'done' && !before.turns.length && before.field === entry.field && isDeepStrictEqual(before.actor, entry.actor)
    && Math.abs(entry.at - before.at) <= SAME_CHANGE_MS
  if (goesOn) return joinEntry(sql, before.id, joined(before.changes, entry.changes), entry.at)
  if (entry.undoable) await endRedo(sql, entry.projectId)
  return writeActivity(sql, entry)
}

/** Two changes to one row as one, or none if they cancel each other. */
function joined([first]: RowChange[], [second]: RowChange[]): RowChange[] {
  const both = { ...first!, after: second!.after } as RowChange
  return isDeepStrictEqual(both.before, both.after) ? [] : [both]
}

interface Work<Result> {
  result: Result
  /** Writes down what was changed. Returns whose steps for undo and redo are different now, or `undefined` for nobody's. */
  record(changes: RowChange[], revision: number): Promise<string | null | undefined>
  /** Whether something other than rows is different now, so that there is a new revision in any case. */
  isNews?: true
}

/** One transaction with everything `work` writes, what it records about that, and a new revision if something changed. */
export async function transact<Result>(
  { database, freeSpace, halfDeleted }: Surroundings, actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Work<Result>>,
): Promise<{ change: Change; result: Result }> {
  needSpace(await freeSpace())
  return database.transaction(async (sql) => {
    const rows = new RowStore(sql, halfDeleted)
    const { result, record, isNews = false } = await work(rows, sql)
    const { changes } = rows
    const { revision } = (await sql.query<{ revision: number }>(
      changes.length || isNews ? 'UPDATE app_state SET revision = revision + 1 RETURNING revision' : 'SELECT revision FROM app_state',
    )).rows[0]!
    const concerned = changes.length || isNews ? await record(changes, revision) : undefined
    const written = changes.map(({ table, id, after }) => ({ table, id, row: after }) as WrittenRow)
    return {
      change: { revision, actor, written, nodeIds: nodesOf(changes), ...(concerned !== undefined && { steps: await readSteps(sql, concerned) }) },
      result,
    }
  })
}

/** The one Project the changes belong to, or `null` for Model groups. Refuses more than one, because undo goes through one at a time. */
export function projectOf(changes: RowChange[]): string | null {
  const projects = new Set(changes.map(({ table, id, before, after }) => {
    if (table === 'projects') return id
    const row = (after ?? before) as Rows[Table]
    return 'projectId' in row ? row.projectId : null
  }))
  if (projects.size > 1) throw new Refusal('Actions sent as one must all change the same Project, or all change Model groups.')
  return [...projects][0] ?? null
}
