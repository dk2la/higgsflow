import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Transaction } from '@electric-sql/pglite'
import { isSameActor, type Actor, type Change, type Part, type PartEntry, type PartToUndo, type Rows } from '../shared/changes'
import { modelPorts } from '../shared/ports'
import { ONLY_THE_USER } from './actions/action'
import { existing } from './actions/board'
import {
  endRedo, findEntries, nodesOf, readSince, RECEIVE_RESULT, turnEntries, UNDO_PART, undidPart, writeActivity, type ActivityEntry,
} from './activity'
import { planPart, type Held, type Plan } from './builtOn'
import type { Recorded } from './fields'
import { Refusal } from './refusal'
import type { RowStore } from './rows'
import { transact, type Surroundings } from './save'
import { TABLES } from './tables'

/** Undoing a part of what was done, although other things were done since. What can be undone is worked out in `builtOn.ts`. */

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
export const lookAtPart = async (rows: RowStore, sql: Transaction, part: Part): Promise<PartToUndo> => shown((await plan(rows, sql, part)).plan)

/** Undoes just what the user `seen`, with one entry in the Activity, or nothing. */
export async function undoPart(
  surroundings: Surroundings, actor: Actor, part: Part, seen: string,
): Promise<{ change: Change; result: { nodeIds: string[] }; entry: number }> {
  let id: number
  const saved = await transact(surroundings, actor, async (rows, sql) => {
    const { projectId, plan: { undone, stays, writes } } = await plan(rows, sql, part)
    const now = shown({ undone, stays, writes })
    if (now.seen !== seen) throw new NotWhatWasSeen(now)
    if (!undone.length) throw new Refusal('Nothing of this can be undone.')
    for (const { table, id: row, before, after } of writes) {
      if (!after) await rows.remove(table, row)
      else if (!before) await rows.insert(table, after)
      else await rows.update(table, row, changedFields(before, after))
    }
    const nodeIds: string[] = []
    for (const node of nodesOf(rows.changes)) if (await rows.get('nodes', node)) nodeIds.push(node)
    return {
      result: { nodeIds },
      isNews: true,
      async record(changes) {
        const at = surroundings.now()
        await endRedo(sql, projectId)
        id = await writeActivity(sql, { projectId, at, actor, actions: [UNDO_PART], summary: summaryOf(undone), changes, undoable: true, field: null })
        await turnEntries(sql, undone, id, { what: 'undone', actor, at })
        return projectId
      },
    }
  })
  return { ...saved, entry: id! }
}

const changedFields = (before: object, after: object) =>
  Object.fromEntries(Object.entries(after).filter(([field, value]) => !isDeepStrictEqual(value, (before as Record<string, unknown>)[field])))

/** Completes "Undo: ", like every summary. */
function summaryOf([first, ...others]: ActivityEntry[]): string {
  if (others.length) {
    const byOne = others.every(({ actor }) => isSameActor(actor, first!.actor)) && first!.actor.kind === 'agent' ? ` by ${first!.actor.name}` : ''
    return `take back ${others.length + 1} changes${byOne}`
  }
  if (!undidPart(first!)) return `take back "${first!.summary}"`
  return first!.summary.startsWith('take back ') ? first!.summary.replace('take back', 'bring back') : first!.summary.replace('bring back', 'take back')
}

const entryOf = ({ id, at, actor, summary }: ActivityEntry): PartEntry => ({ id, at, actor, summary })

function shown({ undone, stays, writes }: Plan): PartToUndo {
  // Also what is written belongs to it: an entry can grow while more is typed, and then goes back further.
  const seen = createHash('sha256').update(JSON.stringify([undone.map(({ id }) => id), stays.map(({ entry, why }) => [entry.id, why]), writes.map(({ table, id, before, after }) => (
    [table, id, ...(before && after ? [changedFields(after, before), changedFields(before, after)] : [before, after])]
  ))])).digest('hex')
  return { undone: undone.map(entryOf), stays: stays.map(({ entry, why }) => ({ ...entryOf(entry), why })), seen }
}

async function plan(rows: RowStore, sql: Transaction, part: Part): Promise<{ projectId: string | null; plan: Plan }> {
  const ids = [...new Set('from' in part ? [part.from] : part.entries)]
  const named = await findEntries(sql, ids)
  if (!ids.length || named.length < ids.length) throw new Refusal('This is not in the Activity any more.')
  const { projectId, actor } = named[0]!
  if (named.some((each) => each.projectId !== projectId)) throw new Refusal('Only changes of one Project can be undone together, or only those to Model groups.')
  if (projectId !== null) await existing(rows, 'projects', projectId)

  const entries = await readSince(sql, projectId, Math.min(...ids))
  const isMeant = 'from' in part ? (entry: ActivityEntry) => isSameActor(entry.actor, actor) : ({ id }: ActivityEntry) => ids.includes(id)
  // Nobody did it by hand that a Result arrived, so that is not named among what stays.
  const chosen = entries.filter((entry) => isMeant(entry) && !entry.actions.includes(RECEIVE_RESULT))
  if (!chosen.length) {
    throw new Refusal(named.some(({ state }) => state === 'done') ? 'Generated Results are never removed.' : ids.length === 1 && !('from' in part) ? `"${named[0]!.summary}" is undone already.` : 'All of this is undone already.')
  }
  const known = {
    entries, chosen: new Set(chosen.map(({ id }) => id)), rows: await rowsIn(rows, projectId), ports: await portsBefore(rows, chosen),
  }
  return { projectId, plan: planPart(known) }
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
