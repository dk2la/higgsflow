import { z } from 'zod'
import { Refusal } from '../core'
import { leftOf } from '../shared/budget'
import { shownProject, type Rows, type Snapshot } from '../shared/changes'
import { bytesOf, MOST_BYTES, named, Room } from './size'
import { defineReading, goOnFrom } from './tool'

/** For tools that are about one Project. */
export const projectId = z.string().optional().describe('Left out, it is the Project the user has open.')

/** The Project of this id or, without one, the one the user has open. */
export function findProject({ rows, lastProjectId }: Snapshot, id?: string): Rows['projects'] {
  const project = id === undefined ? shownProject(rows, lastProjectId) : rows.projects.find((each) => each.id === id)
  if (!project) throw new Refusal(id === undefined ? 'There is no Project.' : 'This Project no longer exists.')
  return project
}

/** What Agents may still spend in the Project without asking. Nothing if it has no Budget. */
export function budgetOf({ rows }: Snapshot, project: Rows['projects']): { budgetLeft?: number } {
  const left = leftOf(project, rows.runs, rows.jobs)
  return left === null ? {} : { budgetLeft: left }
}

/** How an answer names the Project it is about. */
export const projectHead = (snapshot: Snapshot, project: Rows['projects']) => ({
  ...named(project), ...(project.id === shownProject(snapshot.rows, snapshot.lastProjectId)?.id && { open: true as const }), ...budgetOf(snapshot, project),
})

export const listProjects = defineReading({
  name: 'list_projects',
  description: 'Lists the Projects with their ids and the number of their Nodes, and says which one is open: that is what the user is looking at. "budgetLeft" is there if the user gave the Project a Budget: Runs that fit into it start without their Approval.',
  input: z.strictObject({ from: goOnFrom.optional() }),
  async read({ from }, core) {
    const snapshot = await core.snapshot()
    const { rows, lastProjectId } = snapshot
    const shown = shownProject(rows, lastProjectId)
    const nodes = Map.groupBy(rows.nodes, (node) => node.projectId)
    const open = shown ? { open: named(shown) } : {}
    const { shown: projects, next } = new Room(MOST_BYTES - bytesOf(open) - 500)
      .fill(rows.projects, (project) => ({ ...named(project), nodes: nodes.get(project.id)?.length ?? 0, ...budgetOf(snapshot, project) }), from)
    return {
      ...open, projects,
      ...(next !== null && { more: `${rows.projects.length - next} of ${rows.projects.length} Projects are missing here. Ask again with from ${next}.` }),
    }
  },
})
