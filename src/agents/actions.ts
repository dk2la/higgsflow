import { z } from 'zod'
import { checkInput, Refusal, type ActionDescription } from '../core'
import { madeStep, type Actor, type Outcome, type Turned } from '../shared/changes'
import { askedUser } from './approvals'
import { budgetOf } from './projects'
import { listed, shorten } from './size'
import { inJson, type CoreForAgents, type Tool } from './tool'

type Accepted = Extract<Outcome, { ok: true }>

/** Tells the Agent why not, in the sentence the user would see. */
function accepted(outcome: Outcome): Accepted {
  if (!outcome.ok) throw new Refusal(outcome.reason)
  return outcome
}

/** What an Agent has to name to undo what it just did. Nothing if that cannot be undone, or if nothing was changed. */
function stepOf(outcome: Accepted) {
  const step = madeStep(outcome)
  return step && { step: { id: step.id, summary: shorten(step.summary, 400) } }
}

/** What an Agent has to know to plan on, if it just started Runs on the Budget. */
async function budgetAfter({ change }: Accepted, core: CoreForAgents) {
  const projectId = change.written.flatMap(({ table, row }) => (table === 'runs' && row?.budgetId ? row.projectId : []))[0]
  if (projectId === undefined) return {}
  const snapshot = await core.snapshot()
  const project = snapshot.rows.projects.find(({ id }) => id === projectId)
  return { withinBudget: true, ...(project && budgetOf(snapshot, project)) }
}

/**
 * The tools that change something: one for every Action, as it describes itself, unless only the user may do it. Nobody has to
 * add a new Action anywhere else.
 */
export const actionTools = (actions: ActionDescription[]): Tool[] => {
  const open = actions.filter(({ userOnly }) => !userOnly)
  return [...open.map(actionTool), doTogether(open.filter(({ alone }) => !alone).map(({ name }) => name)), undo, redo]
}

const ASKS: Record<NonNullable<ActionDescription['needsApproval']>, string> = {
  credits: ' Unless it fits into what is left of the Budget of the Project, the user is asked for their Approval first. The answer then has its id, and wait_for_approval tells what became of it. If it fits, the answer says "withinBudget", with what is left now.',
  deletion: ' The user is asked for their Approval first. The answer has its id, and wait_for_approval tells what became of it.',
}

const actionTool = ({ name, description, input, needsApproval }: ActionDescription): Tool => ({
  name, description: needsApproval ? description + ASKS[needsApproval] : description, input, readOnly: false,
  async run(given, { core, actor }) {
    const outcome = await core.run(actor, name, given)
    if (!outcome.ok && outcome.approval) return askedUser(outcome.approval)
    const done = accepted(outcome)
    return inJson({ done: true, ...(done.result !== undefined && { result: done.result }), ...stepOf(done), ...(await budgetAfter(done, core)) })
  },
})

/** So that the answer with all their results stays below what an Agent can take in. */
const MOST_TOGETHER = 200

/** `names` are those of the Actions it takes. The core refuses all others. */
function doTogether(names: string[]): Tool {
  const input = z.strictObject({
    actions: z.array(z.strictObject({
      action: z.string().meta({ description: 'The name of the Action, which is also that of its tool.', enum: names }),
      input: z.looseObject({}).describe('What the tool of this Action takes.'),
    })).max(MOST_TOGETHER, `Send at most ${MOST_TOGETHER} Actions as one.`).describe('The Actions in the order in which they are done.'),
  })
  return {
    name: 'do_together',
    description: 'Does several Actions as one: all of them, or none if one is refused. Use it for what belongs together, such as Nodes with their texts and Links. They are one step for undo. Each sees what those before it did: to use in one what another creates, choose its id yourself. They have to change the same Project, or all change Model groups. Returns the result of each, in their order.',
    readOnly: false,
    input: z.toJSONSchema(input, { io: 'input' }),
    async run(given, { core, actor }) {
      const { actions } = checkInput({ input }, given)
      const outcome = await core.runTogether(actor, actions)
      if (!outcome.ok && outcome.approval) return askedUser(outcome.approval)
      if (!outcome.ok && outcome.refusedAt !== undefined) {
        throw new Refusal(`${outcome.reason} That was Action ${outcome.refusedAt + 1} of ${actions.length}, and none of them was done.`)
      }
      const done = accepted(outcome)
      return inJson({ done: true, results: done.result, ...stepOf(done), ...(await budgetAfter(done, core)) })
    },
  }
}

/** Undo and redo are no Actions, because they make no entry of their own. An Agent has to say which step it means. */
function turn(name: 'undo' | 'redo', description: string, which: string, go: (core: CoreForAgents, actor: Actor, step: number) => Promise<Outcome>): Tool {
  const input = z.strictObject({ step: z.int('Say which step you mean: give its number.').describe(which) })
  return {
    name, description, readOnly: false,
    input: z.toJSONSchema(input, { io: 'input' }),
    async run(given, { core, actor }) {
      const { result } = accepted(await go(core, actor, checkInput({ input }, given).step))
      const { nodeIds, staysIn } = result as Turned
      return inJson({ done: true, ...listed('changedNodes', nodeIds, 8000, (id) => id), ...(staysIn && { staysIn }) })
    },
  }
}

const undo = turn(
  'undo',
  'Takes back one step: an Action, or several sent as one. Only the newest step of a Project, or of the Model groups, can be taken back, whoever made it. If another one came after the step you name, nothing is undone and you are told which it is: do not take back what the user did unless they want that. A step that reached several Projects is taken back in all of them, but not in those that staysIn names, where something else came after it. Runs and their Results stay.',
  'The id of the step, as the tool that made it answered. read_activity has it too.',
  (core, actor, step) => core.undoStep(actor, step),
)

const redo = turn(
  'redo',
  'Brings back the step that was undone last, unless something else was done since.',
  'The id of the step, which is the one it had when it was undone.',
  (core, actor, step) => core.redoStep(actor, step),
)
