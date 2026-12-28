import { z } from 'zod'
import { creditsFor, inCredits } from '../../shared/credits'
import { prepareDeletion, projectName, removeProject } from '../deleting'
import { fingerprintOf, packProject } from '../projectFile'
import { defineAction, StageAgain } from './action'
import { existing, idFor, newId } from './board'

export const createProject = defineAction({
  name: 'create_project',
  description: 'Creates an empty Project. Returns its id.',
  input: z.strictObject({ id: newId, name: z.string().default('Untitled project').describe('Its name.') }),
  undoable: false,
  async run({ input, rows }) {
    const id = await idFor(rows, 'projects', input.id)
    await rows.insert('projects', { id, name: input.name, budget: null, position: await rows.nextPosition() })
    return { summary: `create ${projectName(input.name)}`, result: { id } }
  },
})

export const renameProject = defineAction({
  name: 'rename_project',
  description: 'Renames a Project.',
  input: z.strictObject({ id: z.string().describe('The id of the Project.'), name: z.string().describe('The new name.') }),
  async run({ input, rows }) {
    const project = await existing(rows, 'projects', input.id)
    await rows.update('projects', project.id, { name: input.name })
    return { summary: `rename ${projectName(project.name)}`, field: `name of ${project.id}` }
  },
})

/** So that a slip while typing does not give away everything. */
const MOST_CREDITS = 1_000_000

export const setBudget = defineAction({
  name: 'set_budget',
  description: 'Sets, changes or ends the Budget of a Project: the Credits all Agents together may spend in it from now on without Approval. Each Run they start lowers it. Cannot be undone.',
  input: z.strictObject({
    id: z.string().describe('The id of the Project.'),
    credits: z.number('Give the budget as a number of credits.')
      .min(0.01, 'A budget needs more than 0 credits. To have none, end it.')
      .max(MOST_CREDITS, `A budget can have at most ${MOST_CREDITS.toLocaleString('en-US')} credits.`)
      .nullable().describe('What Agents may spend from now on, whatever is left now. null ends the Budget.'),
  }),
  undoable: false,
  userOnly: true,
  async run({ input, rows, newId: makeId }) {
    const project = await existing(rows, 'projects', input.id)
    const credits = input.credits === null ? null : creditsFor(input.credits, 1)
    await rows.update('projects', project.id, { budget: credits === null ? null : { id: makeId(), credits } })
    if (credits === null) return { summary: 'end the budget' }
    return { summary: `${project.budget ? 'change' : 'set'} the budget to ${inCredits(credits)}` }
  },
})

export const deleteProject = defineAction({
  name: 'delete_project',
  description: 'Deletes a Project. Its folder goes to the Trash of the Mac with an export inside, which import_project brings back. Results that are still being generated are lost. Cannot be undone, and cannot be sent together with other Actions.',
  input: z.strictObject({ id: z.string().describe('The id of the Project.') }),
  alone: true,
  undoable: false,
  needsApproval: 'deletion',
  async stage({ id }, staging) {
    const { deletion, cancel } = await prepareDeletion(id, staging)
    return { staged: [], found: deletion, cancel }
  },
  async run({ input, rows, found }) {
    const project = await existing(rows, 'projects', input.id)
    if (fingerprintOf(await packProject(rows, project)) !== found.fingerprint) {
      throw new StageAgain(`"${projectName(project.name)}" was not deleted, because it kept changing meanwhile. Try again when nothing is working on it.`)
    }
    const { summary } = await removeProject(rows, project.id)
    // Last, when nothing can be refused any more.
    await found.toTrash()
    return { summary }
  },
})
