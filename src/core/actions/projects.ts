import { z } from 'zod'
import { defineAction } from './action'
import { existing, idFor, newId } from './board'

export const projectName = (name: string) => name.trim() || 'Untitled project'

export const createProject = defineAction({
  name: 'create_project',
  description: 'Creates an empty Project. Returns its id.',
  input: z.strictObject({ id: newId, name: z.string().default('Untitled project') }),
  undoable: false,
  async run({ input, rows }) {
    const id = await idFor(rows, 'projects', input.id)
    await rows.insert('projects', { id, name: input.name, position: await rows.nextPosition() })
    return { summary: `create ${projectName(input.name)}`, result: { id } }
  },
})

export const renameProject = defineAction({
  name: 'rename_project',
  description: 'Renames a Project.',
  input: z.strictObject({ id: z.string().describe('The id of the Project.'), name: z.string() }),
  async run({ input, rows }) {
    const project = await existing(rows, 'projects', input.id)
    await rows.update('projects', project.id, { name: input.name })
    return { summary: `rename ${projectName(project.name)}`, field: `name of ${project.id}` }
  },
})
