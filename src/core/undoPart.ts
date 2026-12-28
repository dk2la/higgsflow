import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Transaction } from '@electric-sql/pglite'
import { isSameActor, type Actor, type Change, type Part, type PartEntry, type PartToUndo, type Rows, type Turned } from '../shared/changes'
import { modelPorts } from '../shared/ports'
import { ONLY_THE_USER } from './actions/action'
import {
  endRedo, entriesOfMessage, findEntries, isOf, nodesOf, readSince, RECEIVE_RESULT, reversed, tiedTo, turnedFor, turnEntries, UNDO_PART, undidPart,
  writeActivity, type ActivityEntry,
} from './activity'
import { planPart, type Held, type Plan } from './builtOn'
import type { Recorded } from './fields'
import { Refusal } from './refusal'
import { RowStore } from './rows'
import { transactAll, type Surroundings } from './save'
import { TABLES } from './tables'

/**
 * Undoing a part of what was done, although other things were done since. What can be undone is worked out in `builtOn.ts`, for each
 * Project by itself, and the Model groups. All of it is one thing for the user: they see it together, it is undone together or not at
 * all, and the entries this makes in several Projects are tied, so that `⌘Z` takes them back as one step.
 */

/** Thrown when something else would be undone than what the user saw. Nothing was changed. */
export class NotWhatWasSeen extends Refusal {
  readonly part: PartToUndo

  constructor(part: PartToUndo) {
    super('Something changed meanwhile, so nothing was undone. This is what would happen now.')
    this.part = part
  }
}

/** Agents take back their own steps with undo, one after the other. */
export function needUser(actor: Actor): void {
  if (actor.kind !== 'user') throw new Refusal(ONLY_THE_USER)
}

/** What undoing it would do now. Changes nothing. */
export const lookAtPart = async (surroundings: Surroundings, sql: Transaction, part: Part): Promise<PartToUndo> => shown(await plan(surroundings, sql, part))

/** Undoes just what the user `seen`, with one entry in the Activity of each Project it reaches, or nothing. */
export const undoPart = (
  surroundings: Surroundings, actor: Actor, part: Part, seen: string,
): Promise<{ change: Change; others: Change[]; result: Turned; entry: number }> =>
  transactAll(surroundings, actor, async (one, sql) => {
    const scopes = await plan(surroundings, sql, part)
    const now = shown(scopes)
    if (now.seen !== seen) throw new NotWhatWasSeen(now)
    const reached = scopes.filter(({ undone }) => undone.length)
    if (!reached.length) throw new Refusal('Nothing of this can be undone.')
    const tie = reached.length > 1 ? `part ${randomUUID()}` : null
    const at = surroundings.now()
    const entries: number[] = []
    const changes: Change[] = []
    const nodeIds: string[] = []
    for (const { projectId, undone, writes, backAgain } of reached) {
      const { change } = await one(async (rows) => {
        for (const { table, id, before, after } of writes) {
          if (!after) await rows.remove(table, id)
          else if (!before) await rows.insert(table, after)
          else await rows.update(table, id, changedFields(before, after))
        }
        for (const node of nodesOf(rows.changes)) if (await rows.get('nodes', node)) nodeIds.push(node)
        return {
          result: null,
          isNews: true,
          async record(written) {
            await endRedo(sql, projectId)
            const summary = summaryOf(undone, backAgain, now.undone.length - undone.length)
            const id = await writeActivity(sql, { projectId, at, actor, actions: [UNDO_PART], summary, changes: written, undoable: true, field: tie })
            await turnEntries(sql, undone.filter((entry) => !backAgain.has(entry.id)), id, { what: 'undone', actor, at })
            await turnEntries(sql, undone.flatMap((entry) => backAgain.get(entry.id) ?? []), id, { what: 'redone', actor, at })
            entries.push(id)
            return projectId
          },
        }
      })
      changes.push(change)
    }
    return { change: changes[0]!, others: changes.slice(1), result: { nodeIds }, entry: entries[0]! }
  })

const changedFields = (before: object, after: object) =>
  Object.fromEntries(Object.entries(after).filter(([field, value]) => !isDeepStrictEqual(value, (before as Record<string, unknown>)[field])))

const ELSEWHERE = / and \d+ changes? elsewhere$/

/** Completes "Undo: ", like every summary. `elsewhere` is how much was undone with it in other Projects. */
function summaryOf([first, ...others]: ActivityEntry[], backAgain: BackAgain, elsewhere: number): string {
  const more = elsewhere ? ` and ${elsewhere} ${elsewhere === 1 ? 'change' : 'changes'} elsewhere` : ''
  if (others.length) {
    const byOne = others.every(({ actor }) => isSameActor(actor, first!.actor)) && first!.actor.kind === 'agent' ? ` by ${first!.actor.name}` : ''
    return `take back ${others.length + 1} changes${byOne}${more}`
  }
  const again = backAgain.get(first!.id)
  if (again) return `bring back "${again.summary}"${more}`
  if (!undidPart(first!)) return `take back "${first!.summary}"${more}`
  const { summary } = first!
  const turned = summary.startsWith('take back ') ? summary.replace('take back', 'bring back') : summary.replace('bring back', 'take back')
  // What it had reached elsewhere, it names already.
  return elsewhere ? turned : turned.replace(ELSEWHERE, '')
}

const entryOf = ({ id, at, actor, summary, projectId }: ActivityEntry): PartEntry => ({ id, at, actor, summary, projectId })

/** The same for all Projects together. */
function shown(scopes: Scope[]): PartToUndo {
  // Also what is written belongs to it: an entry can grow while more is typed, and then goes back further.
  const seen = createHash('sha256').update(JSON.stringify(scopes.map(({ projectId, undone, stays, writes }) => [
    projectId, undone.map(({ id }) => id), stays.map(({ entry, why }) => [entry.id, why]), writes.map(({ table, id, before, after }) => (
      [table, id, ...(before && after ? [changedFields(after, before), changedFields(before, after)] : [before, after])]
    )),
  ]))).digest('hex')
  const newestFirst = (one: PartEntry, other: PartEntry) => other.id - one.id
  return {
    undone: scopes.flatMap(({ undone }) => undone.map(entryOf)).toSorted(newestFirst),
    stays: scopes.flatMap(({ stays }) => stays.map(({ entry, why }) => ({ ...entryOf(entry), why }))).toSorted(newestFirst), seen,
  }
}

/**
 * Entries that an Agent undid for a message, by their id. Taking that back does them again, so among what is chosen each stands as an
 * entry that did the opposite.
 */
type BackAgain = ReadonlyMap<number, ActivityEntry>

/** What there is to undo, in the Activity of one Project or of the Model groups. */
interface Scope extends Plan {
  projectId: string | null
  backAgain: BackAgain
}

interface Chosen {
  entries: ActivityEntry[]
  backAgain?: BackAgain
  /** What to say if there are none. */
  none: string
}

async function plan({ halfDeleted }: Surroundings, sql: Transaction, part: Part): Promise<Scope[]> {
  const { entries, backAgain = new Map(), none } = 'message' in part ? await chosenBy(sql, part.message) : await chosenAmong(sql, part)
  if (!entries.length) throw new Refusal(none)
  const rows = new RowStore(sql)
  const scopes: Scope[] = []
  for (const [projectId, chosen] of Map.groupBy(entries, (entry) => entry.projectId)) {
    const isThere = projectId === null || (await rows.get('projects', projectId)) !== null
    const gone = isThere ? halfDeleted.get(projectId ?? '') : 'Its Project was deleted.'
    const planned = gone === undefined ? await planIn(rows, sql, projectId, chosen) : { undone: [], stays: chosen.map((entry) => ({ entry, why: [gone] })), writes: [] }
    scopes.push({ ...planned, projectId, backAgain })
  }
  return scopes
}

/** Nobody did it by hand that a Result arrived, so that is not named among what stays. */
const isLeft = ({ state, actions }: ActivityEntry): boolean => state === 'done' && !actions.includes(RECEIVE_RESULT)

async function chosenAmong(sql: Transaction, part: { entries: number[] } | { from: number }): Promise<Chosen> {
  const ids = [...new Set('from' in part ? [part.from] : part.entries)]
  const named = await findEntries(sql, ids)
  if (!ids.length || named.length < ids.length) throw new Refusal('This is not in the Activity any more.')
  const all = new Map(named.map((entry) => [entry.id, entry]))
  if ('from' in part) for (const entry of await readSince(sql, named[0]!.projectId, part.from)) if (isSameActor(entry.actor, named[0]!.actor)) all.set(entry.id, entry)
  // Undoing a part is one thing, also where it reached other Projects.
  for (const entry of named) for (const tied of isLeft(entry) ? await tiedTo(sql, entry) : []) all.set(tied.id, tied)
  return {
    entries: [...all.values()].filter(isLeft),
    none: named.some(({ state }) => state === 'done') ? 'Generated Results are never removed.' : ids.length === 1 && !('from' in part) ? `"${named[0]!.summary}" is undone already.` : 'All of this is undone already.',
  }
}

/** What an Agent did for a message of the chat, and what it undid and redid for it. */
async function chosenBy(sql: Transaction, message: string): Promise<Chosen> {
  const { rows: [said] } = await sql.query<{ state: string }>('SELECT state FROM messages WHERE id = $1', [message])
  if (said?.state === 'working') throw new Refusal('The Agent is still working on this message. Stop it first, then undo what came from it.')
  const all = await entriesOfMessage(sql, message)
  const turned = all.flatMap((entry) => {
    const turn = isOf(entry, message) ? null : turnedFor(entry, message)
    return turn ? [{ entry, turn }] : []
  })
  const backAgain = new Map(turned.flatMap(({ entry, turn }) => (turn.what === 'undone' ? [[entry.id, entry] as const] : [])))
  // What the message did before is there again with the undoing that it undid, and goes with it.
  const own = all.filter((entry) => isOf(entry, message) && isLeft(entry) && !entry.turns.some(({ part }) => part !== undefined && backAgain.has(part)))
  return {
    entries: [...own, ...turned.map(({ entry, turn: { what, actor, at } }): ActivityEntry => (what === 'redone'
      ? { ...entry, actor, at, summary: `redo: ${entry.summary}` }
      : { ...entry, actor, at, summary: `undo: ${entry.summary}`, actions: [UNDO_PART], changes: reversed(entry.changes) }))],
    backAgain, none: all.length ? 'All of this is undone already.' : 'Nothing was changed for this message.',
  }
}

async function planIn(rows: RowStore, sql: Transaction, projectId: string | null, chosen: ActivityEntry[]): Promise<Plan> {
  const ids = new Set(chosen.map(({ id }) => id))
  // Undo and redo go backwards, so an entry that was undone or redone has its place among the others all the same.
  const others = (await readSince(sql, projectId, Math.min(...ids))).filter(({ id }) => !ids.has(id))
  const entries = [...chosen, ...others].toSorted((one, other) => other.id - one.id)
  return planPart({ entries, chosen: ids, rows: await rowsIn(rows, projectId), ports: await portsBefore(rows, chosen) })
}

/** All that undo has to look at, with what it leaves alone. */
async function rowsIn(rows: RowStore, projectId: string | null): Promise<Held[]> {
  const held = async <T extends Recorded>(table: T, where: Partial<Rows[T]>) => (await rows.all(table, where)).map((row) => ({ table, id: row.id, row }) as Held)
  if (projectId === null) return held('modelGroups', {})
  const found = await held('projects', { id: projectId })
  for (const [table, { columns }] of Object.entries(TABLES)) if ('projectId' in columns) found.push(...(await held(table as 'nodes', { projectId })))
  return found
}

/** The Ports of all Models that Nodes would get back. */
async function portsBefore(rows: RowStore, entries: ActivityEntry[]): Promise<Map<string, ReadonlySet<string>>> {
  const ports = new Map<string, ReadonlySet<string>>()
  const ids = new Set(entries.flatMap(({ changes }) => changes.flatMap(({ table, before }) => (table === 'nodes' && before?.modelId ? [before.modelId] : []))))
  for (const id of ids) {
    const model = await rows.get('models', id)
    if (model?.params) ports.set(id, new Set(modelPorts({ ...model, params: model.params, rules: model.rules ?? [] }).map((port) => port.id)))
  }
  return ports
}
