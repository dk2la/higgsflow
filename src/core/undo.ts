import { isDeepStrictEqual } from 'node:util'
import type { Transaction } from '@electric-sql/pglite'
import { tooLong } from '../shared/board'
import { isSameActor, type Actor, type Change, type Rows, type Table, type Turned } from '../shared/changes'
import { reaches, takesMany } from '../shared/ports'
import { existing } from './actions/board'
import {
  arrivedSince, findEntry, giveUp, isLeftByUndo, markRedone, markUndone, nodesOf, reversed, tiedTo, toRedo, toUndo, turnUndoneBy, undidPart,
  type ActivityEntry,
} from './activity'
import { projectName } from './deleting'
import { Refusal } from './refusal'
import { RowStore, type RowChange } from './rows'
import { transact, transactAll, type Surroundings, type Work } from './save'
import { TABLES } from './tables'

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
  together(surroundings, 'undo', actor, find, async (entry, elsewhere, rows, sql) => {
    // A Node that undoing a part brought back can have Results that were not decided about before that either.
    const arrived = undidPart(entry) ? await arrivedSince(sql, entry) : undefined
    return {
      result: await turn(rows, 'undo', entry, elsewhere, reversed(entry.changes), arrived),
      isNews: true,
      async record(changes, revision) {
        // What undo itself had to change, such as moving Results to the Trash, is brought back by redo as well.
        await markUndone(sql, entry.id, [...entry.changes.filter(isLeftByUndo), ...reversed(changes)], revision, { actor, at: surroundings.now() })
        await turnUndoneBy(sql, entry, { what: 'redone', actor, at: surroundings.now() })
        return entry.projectId
      },
    }
  })

const redo = (surroundings: Surroundings, actor: Actor, find: Find) =>
  together(surroundings, 'redo', actor, find, async (entry, elsewhere, rows, sql) => ({
    result: await turn(rows, 'redo', entry, elsewhere, entry.changes),
    isNews: true,
    async record(changes) {
      await markRedone(sql, entry.id, [...entry.changes.filter(isLeftByUndo), ...changes], { actor, at: surroundings.now() })
      await turnUndoneBy(sql, entry, { what: 'undone', actor, at: surroundings.now() })
      return entry.projectId
    },
  }))

/** `elsewhere` says where the entry is, unless it is the one that was asked for. Gives the Nodes that are different now. */
type Take = (entry: ActivityEntry, elsewhere: string | null, rows: RowStore, sql: Transaction) => Promise<Work<string[]>>

/**
 * Undoes or redoes an entry with those that are tied to it, or nothing. Undo and redo go backwards in every Project, so an entry in
 * another one goes along only if it comes next there. Otherwise it stays, and the result names the Project.
 */
const together = (
  surroundings: Surroundings, what: 'undo' | 'redo', actor: Actor, find: Find, take: Take,
): Promise<{ change: Change; others: Change[]; result: Turned }> =>
  transactAll(surroundings, actor, async (one, sql) => {
    const looking = new RowStore(sql)
    const entry = await find(looking, sql)
    const { change, result: nodeIds } = await one((rows) => take(entry, null, rows, sql))
    const others: Change[] = []
    const staysIn: (string | null)[] = []
    for (const tied of await tiedTo(sql, entry)) {
      const { projectId, state } = tied
      const project = projectId === null ? null : await looking.get('projects', projectId)
      // A deleted Project is not brought back. And it may be undone or redone there already.
      if ((projectId !== null && !project) || (what === 'undo' ? state !== 'done' : state === 'done')) continue
      const next = await (what === 'undo' ? toUndo : toRedo)(sql, projectId)
      if (next?.id !== tied.id) {
        staysIn.push(projectId)
        continue
      }
      const other = await one((rows) => take(tied, project ? `"${projectName(project.name)}"` : 'the Model groups', rows, sql))
      others.push(other.change)
      nodeIds.push(...other.result)
    }
    return { change, others, result: { nodeIds, ...(staysIn.length && { staysIn }) } }
  })

/**
 * Writes the rows from `before` to `after`. Everything that can be undone is undone in order, so they are normally as the
 * entry left them. If something undo passes over has changed them since, or needs them, nothing is done. Runs stay as they are.
 * `elsewhere` says where the entry is, unless it is where the user pressed.
 */
async function turn(
  rows: RowStore, what: 'undo' | 'redo', entry: ActivityEntry, elsewhere: string | null, all: RowChange[], arrived?: ReadonlySet<string>,
): Promise<string[]> {
  const { projectId, summary } = entry
  const changes = all.filter((change) => !isLeftByUndo(change))
  const before = projectId === null ? null : await textsOf(rows, projectId)
  const fits = await write(rows, changes, arrived) && (before === null || await isWhole(rows, projectId!, changes, before))
  if (!fits) {
    const said = `${what === 'undo' ? 'Undoing' : 'Redoing'} "${summary}" would damage a later change${elsewhere === null ? '' : ` in ${elsewhere}`}, so nothing was done.`
    const next = elsewhere !== null
      ? `${what === 'undo' ? 'Undo' : 'Redo'} again to leave that out.`
      : what === 'undo' ? 'Undo again to take back the change before it.' : 'Redo again to bring back the change after it.'
    throw new DoesNotFit(`${said} ${next}`, entry)
  }
  const nodeIds: string[] = []
  for (const id of nodesOf(changes)) if (await rows.get('nodes', id)) nodeIds.push(id)
  return nodeIds
}

/** False when a row is not as it was left. Given those that `arrived`, only they go to the Trash with their Node. */
async function write(rows: RowStore, changes: RowChange[], arrived?: ReadonlySet<string>): Promise<boolean> {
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
      if (!arrived || arrived.has(result.id)) await rows.update('results', result.id, { status: 'trashed' })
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

  // What a Run makes of it would come from nowhere, and only it can say what became of the Run.
  const removed = new Set(changes.flatMap(({ table, id, after }) => (table === 'results' && !after ? id : [])))
  if (removed.size && (await rows.all('runs', { projectId })).some(({ resultId }) => resultId !== null && removed.has(resultId))) return false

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
