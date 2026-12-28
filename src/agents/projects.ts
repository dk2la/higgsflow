import { z } from 'zod'
import { shownProject } from '../shared/changes'
import { bytesOf, MOST_BYTES, named, Room } from './size'
import { defineReading, goOnFrom } from './tool'

export const listProjects = defineReading({
  name: 'list_projects',
  description: 'Lists the Projects with their ids and the number of their Nodes, and says which one is open: that is what the user is looking at.',
  input: z.strictObject({ from: goOnFrom.optional() }),
  async read({ from }, core) {
    const { rows, lastProjectId } = await core.snapshot()
    const shown = shownProject(rows, lastProjectId)
    const nodes = Map.groupBy(rows.nodes, (node) => node.projectId)
    const open = shown ? { open: named(shown) } : {}
    const { shown: projects, next } = new Room(MOST_BYTES - bytesOf(open) - 500)
      .fill(rows.projects, (project) => ({ ...named(project), nodes: nodes.get(project.id)?.length ?? 0 }), from)
    return {
      ...open, projects,
      ...(next !== null && { more: `${rows.projects.length - next} of ${rows.projects.length} Projects are missing here. Ask again with from ${next}.` }),
    }
  },
})
