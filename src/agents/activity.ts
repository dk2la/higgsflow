import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { ActivityEntry } from '../core'
import { stepsOf, type Actor, type Rows } from '../shared/changes'
import { findProject, projectHead } from './projects'
import { bytesOf, listed, MOST_BYTES, named, nameOf, Room, shorten } from './size'
import { defineReading } from './tool'

type Changes = ActivityEntry['changes']
type Named = { id: string; name: string }

/** How many entries are read at once. Seldom do more fit into an answer. */
const AT_ONCE = 100

const STATES: Record<ActivityEntry['state'], string> = { done: 'done', undone: 'undone', replaced: 'undone, and cannot be redone' }

/** The Nodes an entry wrote, or else those whose Ports or Results it did. One that is gone has the name it had. */
function nodesIn(changes: Changes, onBoard: Map<string, Named>): (Named & { deleted?: true })[] {
  const written = changes.flatMap(({ table, before, after }) => (table === 'nodes' ? [(before ?? after)!] : []))
  const around = changes.flatMap(({ table, before, after }) => {
    const row = after ?? before
    if (table === 'links') return [(row as Rows['links']).to]
    return table === 'attachedAssets' || table === 'results' || table === 'runs' ? [(row as Rows['attachedAssets' | 'results' | 'runs']).nodeId] : []
  })
  if (!written.length) return [...new Set(around)].flatMap((id) => onBoard.get(id) ?? [])
  return written.map((row) => onBoard.get(row.id) ?? { id: row.id, name: row.name, deleted: true })
}

export const readActivity = defineReading({
  name: 'read_activity',
  description: 'Reads what was done in a Project and by whom, newest first: what the user changed, and what they undid of your work. "turns" says who undid and redid a change later. "step" is what undo and redo call it, and "undoNext" and "redoNext" are the steps that come next.',
  input: z.strictObject({
    projectId: z.string().nullable().optional().describe('Left out, it is the Project the user has open. null is for the changes to Model groups, which belong to no Project.'),
    before: z.int('Give a step.').optional().describe('Only what was done before this step, as the answer before said.'),
  }),
  async read({ projectId, before }, core, { actor }) {
    const snapshot = await core.snapshot()
    const project = projectId === null ? null : projectHead(snapshot, findProject(snapshot, projectId))
    const entries = await core.activityOf(project?.id ?? null, AT_ONCE + 1, before)
    const by = (who: Actor) => (who.kind === 'user' ? 'the user' : isDeepStrictEqual(who, actor) ? 'you' : { agent: nameOf(who) })
    const at = (time: number) => new Date(time).toISOString()
    const { undo, redo } = stepsOf(snapshot.steps, project?.id ?? null)
    const head = { project, ...(undo && { undoNext: undo.id }), ...(redo && { redoNext: redo.id }) }
    const onBoard = new Map(snapshot.rows.nodes.map((node) => [node.id, node]))

    const { shown, next } = new Room(MOST_BYTES - bytesOf(head) - 500).fill(entries.slice(0, AT_ONCE), (entry) => ({
      step: entry.id, at: at(entry.at), by: by(entry.actor), did: shorten(entry.summary, 300), state: STATES[entry.state],
      ...listed('nodes', nodesIn(entry.changes, onBoard), 1000, ({ deleted, ...node }) => ({ ...named(node), ...(deleted && { deleted }) })),
      ...listed('modelGroups', entry.changes.flatMap(({ table, before: was, after }) => (table === 'modelGroups' ? [(after ?? was)!] : [])), 500, named),
      // The newest say how it stands. There can be any number.
      ...(entry.turns.length && { turns: entry.turns.slice(-5).map((turn) => ({ what: turn.what, by: by(turn.actor), at: at(turn.at) })) }),
      ...(entry.turns.length > 5 && { earlierTurns: entry.turns.length - 5 }),
    }))
    return {
      ...head, changes: shown,
      ...((next !== null || entries.length > AT_ONCE) && { more: `Older changes are missing here. Ask again with before ${shown.at(-1)!.step}.` }),
    }
  },
})
