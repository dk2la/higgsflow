import { isDeepStrictEqual } from 'node:util'
import type { Transaction } from '@electric-sql/pglite'
import { tooLong } from '../shared/board'
import { isSameActor, type Actor, type Change, type Rows, type Table } from '../shared/changes'
import { reaches, takesMany } from '../shared/ports'
import { existing } from './actions/board'
import { findEntry, giveUp, isLeftByUndo, markRedone, markUndone, toRedo, toUndo, type ActivityEntry } from './activity'
import { Refusal } from './refusal'
import type { RowChange, RowStore } from './rows'
import { transact, type Surroundings } from './save'
import { TABLES } from './tables'

/** The Nodes on the Board that are different after an undo or redo. */
interface Turned {
  nodeIds: string[]
}

/** Thrown when an entry does not fit what is there now. Trying again would not help, so `passOver` it. */
export class DoesNotFit extends Refusal {
  readonly entry: ActivityEntry

  constructor(reason: string, entry: ActivityEntry) {
    super(reason)
    this.entry = entry
  }
}

/** Leaves the entry as it is, so that the next undo or redo goes on with the one after it. */
export const passOver = async (surroundings: Surroundings, actor: Actor, { entry }: DoesNotFit): Promise<Change> =>
  (await transact(surroundings, actor, async (_, sql) => ({
    result: null,
    isNews: true,
    async record() {
      await giveUp(sql, entry.id)
      return entry.projectId
    },
  }))).change

/** Finds the entry to undo or redo, or refuses. */
type Find = (rows: RowStore, sql: Transaction) => Promise<ActivityEntry>

/** Takes back the newest change that can be undone. See `Core.undo`. */
export const undoNext = (surroundings: Surroundings, actor: Actor, projectId: string | null, seen?: number) =>
  undo(surroundings, actor, async (rows, sql) => {
    if (projectId !== null) await existing(rows, 'projects', projectId)
    const entry = await toUndo(sql, projectId)
    if (!entry) throw new Refusal('There is nothing to undo.')
    if (seen !== undefined && entry.id !== seen && !isSameActor(entry.actor, actor)) {
      const who = entry.actor.kind === 'agent' ? entry.actor.name : 'The user'
      throw new Refusal(`${who} just did something else: ${entry.summary}. Undo again to take that back.`)
    }
    return entry
  })

/** Brings back what was undone last. */
export const redoNext = (surroundings: Surroundings, actor: Actor, projectId: string | null) =>
  redo(surroundings, actor, async (rows, sql) => {
    if (projectId !== null) await existing(rows, 'projects', projectId)
    const entry = await toRedo(sql, projectId)
    if (!entry) throw new Refusal('There is nothing to redo.')
    return entry
  })

/** Takes back this step and no other. See `Core.undoStep`. */
export const undoStep = (surroundings: Surroundings, actor: Actor, step: number) =>
  undo(surroundings, actor, async (rows, sql) => {
    const entry = await existingStep(rows, sql, step)
    if (entry.state !== 'done') throw new Refusal(`Step ${step} is undone already.`)
    if (!entry.undoable) throw new Refusal(`Step ${step} cannot be undone.`)
    const next = (await toUndo(sql, entry.projectId))!
    if (next.id !== step) throw new Refusal(`Only the newest change can be undone, and step ${step} is not. That is ${named(next, actor)}.`)
    return entry
  })

/** Brings back this step and no other. */
export const redoStep = (surroundings: Surroundings, actor: Actor, step: number) =>
  redo(surroundings, actor, async (rows, sql) => {
    const entry = await existingStep(rows, sql, step)
    if (entry.state === 'done') throw new Refusal(`Step ${step} is not undone.`)
    if (entry.state === 'replaced') throw new Refusal(`Step ${step} can no longer be redone.`)
    const next = (await toRedo(sql, entry.projectId))!
    if (next.id !== step) throw new Refusal(`Only what was undone last can be redone, and step ${step} was not. That is ${named(next, actor)}.`)
    return entry
  })

async function existingStep(rows: RowStore, sql: Transaction, step: number): Promise<ActivityEntry> {
  const entry = await findEntry(sql, step)
  if (!entry) throw new Refusal(`There is no step ${step}.`)
  if (entry.projectId !== null) await existing(rows, 'projects', entry.projectId)
  return entry
}

function named(entry: ActivityEntry, actor: Actor): string {
  const who = isSameActor(entry.actor, actor) ? 'you' : entry.actor.kind === 'agent' ? entry.actor.name : 'the user'
  return `step ${entry.id} by ${who}: "${entry.summary}"`
}

const undo = (surroundings: Surroundings, actor: Actor, find: Find) =>
  transact<Turned>(surroundings, actor, async (rows, sql) => {
    const entry = await find(rows, sql)
    const { projectId } = entry
    return {
      result: await turn(rows, 'undo', entry, reversed(entry.changes)),
      isNews: true,
      async record(changes, revision) {
        // What undo itself had to change, such as moving Results to the Trash, is brought back by redo as well.
        await markUndone(sql, entry.id, [...entry.changes.filter(isLeftByUndo), ...reversed(changes)], revision, { actor, at: surroundings.now() })
        return projectId
      },
    }
  })

const redo = (surroundings: Surroundings, actor: Actor, find: Find) =>
  transact<Turned>(surroundings, actor, async (rows, sql) => {
    const entry = await find(rows, sql)
    const { projectId } = entry
    return {
      result: await turn(rows, 'redo', entry, entry.changes),
      isNews: true,
      async record(changes) {
        await markRedone(sql, entry.id, [...entry.changes.filter(isLeftByUndo), ...changes], { actor, at: surroundings.now() })
        return projectId
      },
    }
  })

const reversed = (changes: RowChange[]) => changes.map(({ table, id, before, after }) => ({ table, id, before: after, after: before }) as RowChange)

/**
 * Writes the rows from `before` to `after`. Everything that can be undone is undone in order, so they are normally as the
 * entry left them. If something undo passes over has changed them since, or needs them, nothing is done. Runs stay as they are.
 */
async function turn(rows: RowStore, what: 'undo' | 'redo', entry: ActivityEntry, all: RowChange[]): Promise<Turned> {
  const { projectId, summary } = entry
  const changes = all.filter((change) => !isLeftByUndo(change))
  const before = projectId === null ? null : await textsOf(rows, projectId)
  const fits = await write(rows, changes) && (before === null || await isWhole(rows, projectId!, changes, before))
  if (!fits) {
    throw new DoesNotFit(what === 'undo'
      ? `Undoing "${summary}" would damage a later change, so nothing was done. Undo again to take back the change before it.`
      : `Redoing "${summary}" would damage a later change, so nothing was done. Redo again to bring back the change after it.`, entry)
  }
  return { nodeIds: projectId === null ? [] : await nodesOf(rows, changes) }
}

/** False when a row is not as it was left. */
async function write(rows: RowStore, changes: RowChange[]): Promise<boolean> {
  for (const { table, id, before, after } of changes) {
    const now = await rows.get(table, id)
    if ((now === null) !== (before === null)) return false
    // Only the fields that differ: another one may have been changed by something undo passes over.
    const fields = Object.keys(TABLES[table].columns).filter((field) => !before || !after || !isDeepStrictEqual(valueOf(before, field), valueOf(after, field)))
    // A field that did not exist yet when the entry was written says nothing.
    if (now && fields.some((field) => valueOf(before!, field) !== undefined && !isDeepStrictEqual(valueOf(now, field), valueOf(before!, field)))) return false
    if (!after) await rows.remove(table, id)
    else if (!before) await rows.insert(table, after)
    else await rows.update(table, id, Object.fromEntries(fields.map((field) => [field, valueOf(after, field)])))
  }
  // As when a Node is deleted: its Assets stay, and Results not decided about go to the Trash.
  for (const { table, id, before, after } of changes) {
    if (table !== 'nodes' || after) continue
    for (const result of await rows.all('results', { projectId: before!.projectId, nodeId: id, status: 'new' })) {
      await rows.update('results', result.id, { status: 'trashed' })
    }
  }
  return true
}

const valueOf = (row: Rows[Table], field: string): unknown => (row as unknown as Record<string, unknown>)[field]

/** What decides how long the texts are. */
const textsOf = async (rows: RowStore, projectId: string) =>
  ({ nodes: await rows.all('nodes', { projectId }), links: await rows.all('links', { projectId }) })

/** Whether the Board still follows its rules where rows were written. */
async function isWhole(rows: RowStore, projectId: string, changes: RowChange[], before: Awaited<ReturnType<typeof textsOf>>): Promise<boolean> {
  const texts = await textsOf(rows, projectId)
  const { links } = texts
  const nodes = new Set(texts.nodes.map(({ id }) => id))
  const results = new Set((await rows.all('results', { projectId })).map(({ id }) => id))
  const attached = await rows.all('attachedAssets', { projectId })
  if (links.some(({ from, to }) => !nodes.has(from) || !nodes.has(to))) return false
  if (attached.some(({ nodeId, resultId }) => !nodes.has(nodeId) || !results.has(resultId))) return false

  if (tooLong(texts, before)) return false

  const isAlone = (nodeId: string, port: string) =>
    takesMany(port)
    || links.filter((link) => link.to === nodeId && link.port === port).length
      + attached.filter((asset) => asset.nodeId === nodeId && asset.port === port).length <= 1
  return changes.every(({ table, after }) => {
    if (table === 'links' && after) {
      const twins = links.filter(({ from, to, port }) => from === after.from && to === after.to && port === after.port)
      return twins.length === 1 && !reaches(links, after.to, after.from) && isAlone(after.to, after.port)
    }
    if (table === 'attachedAssets' && after) return isAlone(after.nodeId, after.port)
    return true
  })
}

/** The Nodes that were written, or else those whose Ports or Results were. Only those still on the Board. */
async function nodesOf(rows: RowStore, changes: RowChange[]): Promise<string[]> {
  const written = changes.flatMap(({ table, id }) => (table === 'nodes' ? [id] : []))
  const around = changes.flatMap(({ table, before, after }) => {
    const row = (after ?? before)!
    if (table === 'links') return [(row as Rows['links']).to]
    return table === 'attachedAssets' || table === 'results' ? [(row as Rows['results' | 'attachedAssets']).nodeId] : []
  })
  const there = async (ids: string[]) => {
    const found: string[] = []
    for (const id of new Set(ids)) if (await rows.get('nodes', id)) found.push(id)
    return found
  }
  const nodes = await there(written)
  return nodes.length ? nodes : there(around)
}
