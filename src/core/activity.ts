import type { Transaction } from '@electric-sql/pglite'
import type { Actor, Rows, ShownEntry, StartedBy, Steps, Turn } from '../shared/changes'
import type { RowChange } from './rows'

/**
 * One entry of the Activity: what was done, by whom, and the affected rows before and after. Actions sent as one make
 * one entry, and so does typing in one field. Undo and redo work from these entries and make none of their own. Only undoing a part does.
 */
export interface ActivityEntry {
  id: number
  /** `null` for a change to Model groups, which no Project owns. */
  projectId: string | null
  at: number
  actor: Actor
  /** The names of the Actions, or `RECEIVE_RESULT` or `UNDO_PART`. */
  actions: string[]
  /** What undo would name, such as "delete Anna". */
  summary: string
  /** The rows without this entry and with it, as they were when it was last done, undone or redone. */
  changes: RowChange[]
  undoable: boolean
  state: ShownEntry['state']
  /** What was typed into, if more typing there may join this entry. */
  field: string | null
  /** Every time it was undone or redone since, oldest first. */
  turns: Turn[]
}

/** Undo and redo leave Runs and their Jobs alone, because their Credits are spent. Their Results come with an entry of their own. */
export const isLeftByUndo = ({ table }: RowChange): boolean => table === 'runs' || table === 'jobs'

/** What Higgsfield says about its Models and voices, and when a voice was used, is nobody's work: undo leaves it alone too. */
export const isInActivity = ({ table }: RowChange): boolean => table !== 'models' && table !== 'voices'

/** The changes that take these back, in the same order. */
export const reversed = (changes: RowChange[]): RowChange[] =>
  changes.map(({ table, id, before, after }) => ({ table, id, before: after, after: before }) as RowChange)

/** The Nodes these changes are about. See `Change.nodeIds`. */
export function nodesOf(changes: RowChange[]): string[] {
  const nodes = changes.filter(({ table }) => table === 'nodes')
  const written = nodes.flatMap(({ id, after }) => (after ? [id] : []))
  if (written.length) return written
  const deleted = new Set(nodes.map(({ id }) => id))
  const around = changes.flatMap(({ table, before, after }) => {
    const row = (after ?? before)!
    if (table === 'links') return [(row as Rows['links']).to]
    return table === 'attachedAssets' || table === 'results' || table === 'runs' ? [(row as Rows['attachedAssets' | 'results' | 'runs']).nodeId] : []
  })
  return [...new Set(around)].filter((id) => id && !deleted.has(id))
}

/** An entry for the user to read. */
export const shownEntry = ({ id, at, actor, summary, state, turns, changes, undoable }: ActivityEntry): ShownEntry =>
  ({ id, at, actor, summary, state, turns, undoable: undoable && state === 'done', nodeIds: nodesOf(state === 'done' ? changes : reversed(changes)) })

/** Stands in the Activity for a Result that arrived, or for the end of a Job without one. Nobody can ask for it as an Action. */
export const RECEIVE_RESULT = 'receive_result'
/** Stands in the Activity for undoing a part. What it undid has a turn that names it. */
export const UNDO_PART = 'undo_part'
export const undidPart = ({ actions }: Pick<ActivityEntry, 'actions'>): boolean => actions[0] === UNDO_PART

const COLUMNS = 'id, project_id AS "projectId", at, actor, actions, summary, changes, undoable, state, field, turns'

async function find(sql: Transaction, rest: string, values: unknown[]): Promise<ActivityEntry[]> {
  const { rows } = await sql.query<Omit<ActivityEntry, 'at'> & { at: Date }>(`SELECT ${COLUMNS} FROM activity ${rest}`, values)
  return rows.map((row) => ({ ...row, at: row.at.getTime() }))
}

/** What belongs to a Project, or to the Model groups. Written so that the index is used. */
const within = (projectId: string | null) => (projectId === null ? 'project_id IS NULL AND $1::text IS NULL' : 'project_id = $1')

/** A new entry, which nobody has undone yet. Returns its id. */
export async function writeActivity(sql: Transaction, entry: Omit<ActivityEntry, 'id' | 'state' | 'turns'>): Promise<number> {
  const { rows } = await sql.query<{ id: number }>(
    `INSERT INTO activity (project_id, at, actor, actions, summary, changes, undoable, field) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [entry.projectId, new Date(entry.at), entry.actor, entry.actions, entry.summary, entry.changes, entry.undoable, entry.field],
  )
  return rows[0]!.id
}

export const findEntry = async (sql: Transaction, id: number): Promise<ActivityEntry | null> => (await find(sql, 'WHERE id = $1', [id]))[0] ?? null

/** Newest first. */
export const readActivity = (sql: Transaction, limit: number): Promise<ActivityEntry[]> => find(sql, 'ORDER BY id DESC LIMIT $1', [limit])

/** The entries of one Project, or with `null` of the Model groups, newest first. With `before`, only those older than that entry. */
export const readActivityOf = (sql: Transaction, projectId: string | null, limit: number, before?: number): Promise<ActivityEntry[]> =>
  find(sql, `WHERE ${within(projectId)} AND ($3::bigint IS NULL OR id < $3) ORDER BY id DESC LIMIT $2`, [projectId, limit, before ?? null])

/** The newest entry somebody made on purpose: a Result that arrives does not interrupt typing. */
export async function newestEntry(sql: Transaction, projectId: string | null): Promise<ActivityEntry | null> {
  const [entry] = await find(sql, `WHERE ${within(projectId)} AND actions <> $2 ORDER BY id DESC LIMIT 1`, [projectId, [RECEIVE_RESULT]])
  return entry ?? null
}

export const findEntries = (sql: Transaction, ids: number[]): Promise<ActivityEntry[]> => find(sql, 'WHERE id = ANY($1) ORDER BY id DESC', [ids])

/** All that holds now of what was done since this entry, itself included, newest first. */
export const readSince = (sql: Transaction, projectId: string | null, id: number): Promise<ActivityEntry[]> =>
  find(sql, `WHERE ${within(projectId)} AND id >= $2 AND state = 'done' ORDER BY id DESC`, [projectId, id])

/** The ids of the Results that arrived after this entry. */
export async function arrivedSince(sql: Transaction, { projectId, id }: ActivityEntry): Promise<Set<string>> {
  const entries = await find(sql, `WHERE ${within(projectId)} AND id > $2 AND actions = $3`, [projectId, id, [RECEIVE_RESULT]])
  return new Set(entries.flatMap(({ changes }) => changes.flatMap((change) => (change.table === 'results' ? [change.id] : []))))
}

/** The next entry to undo. */
export async function toUndo(sql: Transaction, projectId: string | null): Promise<ActivityEntry | null> {
  return (await find(sql, `WHERE ${within(projectId)} AND undoable AND state = 'done' ORDER BY id DESC LIMIT 1`, [projectId]))[0] ?? null
}

/** The next entry to redo. Undo goes backwards, so the oldest undone entry is the one undone last. */
export async function toRedo(sql: Transaction, projectId: string | null): Promise<ActivityEntry | null> {
  return (await find(sql, `WHERE ${within(projectId)} AND state = 'undone' ORDER BY id LIMIT 1`, [projectId]))[0] ?? null
}

/** After something new was done, what was undone before it can no longer be redone. */
export async function endRedo(sql: Transaction, projectId: string | null): Promise<void> {
  await sql.query(`UPDATE activity SET state = 'replaced' WHERE ${within(projectId)} AND state = 'undone'`, [projectId])
}

export async function markUndone(sql: Transaction, id: number, changes: RowChange[], revision: number, turn: Omit<Turn, 'what'>): Promise<void> {
  await sql.query(
    `UPDATE activity SET state = 'undone', undone_at = $2, changes = $3, turns = turns || $4::jsonb WHERE id = $1`,
    [id, revision, changes, [{ what: 'undone', ...turn }]],
  )
}

export async function markRedone(sql: Transaction, id: number, changes: RowChange[], turn: Omit<Turn, 'what'>): Promise<void> {
  await sql.query(
    `UPDATE activity SET state = 'done', undone_at = NULL, changes = $2, turns = turns || $3::jsonb WHERE id = $1`,
    [id, changes, [{ what: 'redone', ...turn }]],
  )
}

/** Entries that were undone by the `part`, or are there again without it. Of a part among them, what that had undone turns the other way. */
export async function turnEntries(sql: Transaction, entries: Pick<ActivityEntry, 'id' | 'actions' | 'projectId'>[], part: number, turn: Turn): Promise<void> {
  await sql.query(
    'UPDATE activity SET state = $2, turns = turns || $3::jsonb WHERE id = ANY($1)',
    [entries.map(({ id }) => id), turn.what === 'undone' ? 'replaced' : 'done', [{ ...turn, part }]],
  )
  for (const each of entries) if (undidPart(each)) await turnUndoneBy(sql, each, { ...turn, what: turn.what === 'undone' ? 'redone' : 'undone' })
}

/** The same for all that this entry had undone, if it is one that undid a part. */
export async function turnUndoneBy(sql: Transaction, part: Pick<ActivityEntry, 'id' | 'actions' | 'projectId'>, turn: Turn): Promise<void> {
  if (!undidPart(part)) return
  const undone = await find(sql, `WHERE ${within(part.projectId)} AND turns @> $2::jsonb`, [part.projectId, [{ what: 'undone', part: part.id }]])
  await turnEntries(sql, undone, part.id, turn)
}

/** Undo passes over the entry from now on, or redo if it was undone. */
export async function giveUp(sql: Transaction, id: number): Promise<void> {
  await sql.query(
    `UPDATE activity SET undoable = undoable AND state <> 'done', state = CASE state WHEN 'undone' THEN 'replaced' ELSE state END WHERE id = $1`, [id],
  )
}

/** Adds more typing to an entry. When the text is again what it was before, nothing was done. Returns the id if the entry is still there. */
export async function joinEntry(sql: Transaction, id: number, changes: RowChange[], at: number): Promise<number | undefined> {
  if (changes.length) await sql.query('UPDATE activity SET changes = $2, at = $3 WHERE id = $1', [id, changes, new Date(at)])
  else await sql.query('DELETE FROM activity WHERE id = $1', [id])
  return changes.length ? id : undefined
}

/** Which Agents started the Runs that go on. */
export async function readStartedBy(sql: Transaction): Promise<StartedBy> {
  const { rows } = await sql.query<{ id: string; name: string }>(
    `SELECT runs.id, actor->>'name' AS name FROM runs JOIN activity ON activity.project_id = runs.project_id
     WHERE runs.state = 'running' AND actor->>'kind' = 'agent' AND changes @> jsonb_build_array(jsonb_build_object('table', 'runs', 'id', runs.id))`,
  )
  return Object.fromEntries(rows.map(({ id, name }) => [id, name]))
}

export async function readSteps(sql: Transaction, projectId: string | null): Promise<Steps> {
  const step = async (condition: string, order: string) =>
    (await sql.query<{ id: number; summary: string; undoneAt: number | null }>(
      `SELECT id, summary, undone_at AS "undoneAt" FROM activity WHERE ${within(projectId)} AND ${condition} ORDER BY id ${order} LIMIT 1`,
      [projectId],
    )).rows[0]
  const undo = await step(`undoable AND state = 'done'`, 'DESC')
  const redo = await step(`state = 'undone'`, 'ASC')
  return {
    projectId,
    undo: undo ? { id: undo.id, summary: undo.summary } : null,
    redo: redo ? { id: redo.id, summary: redo.summary, undoneAt: redo.undoneAt! } : null,
  }
}
