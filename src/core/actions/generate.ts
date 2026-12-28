import { z } from 'zod'
import { fingerprint, fullText, linkedAssets, missingFile, problems, runParams } from '../../shared/board'
import { voiceIn } from '../../shared/runs'
import { missingVoiceOf } from '../../shared/voices'
import { orderOf } from '../generator'
import type { KnownModels } from '../models'
import type { Plan } from '../prices'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction, type Context } from './action'
import { modelOf, nameOf, nodeId, nodeOnBoard } from './board'
import { startRun } from './startRun'

/** What a Run of this Node would be for now, and everything that keeps the Node from generating. */
export async function draftRun(
  rows: RowStore, models: KnownModels, missing: Context<unknown>['missing'], id: string,
): Promise<{ plan: Plan; hindrances: string[] }> {
  const { node, board } = await nodeOnBoard(rows, id)
  if (node.kind === 'text') throw new Refusal('A Text Node cannot generate. Link it to a Node that can.')
  const model = await modelOf(models, node)
  const hindrances = problems(board, node, model)
  const needed = new Set(Object.values(linkedAssets(board, node, model)).flat().map((asset) => asset.id))
  for (const asset of board.results.filter((result) => needed.has(result.id))) {
    hindrances.push(...(await missing(asset)).map(missingFile))
  }
  const noVoice = missingVoiceOf(node, model, await rows.all('voices'))
  if (noVoice) hindrances.push(noVoice)
  const plan: Plan = {
    projectId: node.projectId, nodeId: node.id, kind: model.kind, name: node.name, prompt: fullText(board, node), modelId: model.id,
    modelName: model.name, settings: runParams(board, node, model), madeFrom: fingerprint(board, node, model), count: node.variants,
    resultId: null, action: 'generate',
  }
  return { plan, hindrances }
}

async function planRun({ rows, models, missing, notYet }: Pick<Context<unknown>, 'rows' | 'models' | 'missing' | 'notYet'>, id: string, count?: number): Promise<Plan> {
  const { plan, hindrances } = await draftRun(rows, models, missing, id)
  if (count !== undefined && count > plan.count) hindrances.push(`"${nameOf(plan)}" makes ${plan.count === 1 ? 'one variant' : `${plan.count} variants`} at once. Change that first to generate ${count}.`)
  const later = notYet(orderOf(plan))
  if (later) hindrances.push(later)
  if (hindrances.length) throw new Refusal(hindrances)
  return { ...plan, count: count ?? plan.count }
}

export const generate = defineAction({
  name: 'generate',
  description: 'Starts a Run: generates as many Results as the Node has variants, or fewer, which takes Credits. It is refused if it takes more Credits now than you give, or if nobody knows how many. Returns the id of the Run at once; the Results arrive later.',
  input: z.strictObject({
    id: nodeId,
    credits: z.number().nonnegative().describe('The Credits that were shown for all Results of the Run together.'),
    count: z.int().min(1).optional().describe('How many Results, if only some of the variants are to be generated, such as those of the Run before that did not arrive. Left out, all are. Each takes the same Credits.'),
  }),
  undoable: 'stays',
  needsApproval: 'credits',
  async run({ input, ...context }) {
    const { rows, runs, now } = context
    const { node: { projectId, ...node } } = await nodeOnBoard(rows, input.id)
    if ((await rows.all('runs', { projectId, nodeId: node.id, state: 'running' })).some(({ resultId }) => resultId === null)) {
      throw new Refusal(`"${nameOf(node)}" is already generating.`)
    }
    const planned = await runs.priced(node.id, () => planRun(context, node.id, input.count))
    const id = await startRun(context, planned, input.credits, { what: `"${nameOf(node)}"`, again: 'Generate again' })
    const { plan } = planned
    const spoken = voiceIn(plan.settings)
    if (spoken !== null && (await rows.get('voices', spoken))) await rows.update('voices', spoken, { usedAt: now })
    return { summary: `generate ${nameOf(node)}`, result: { id } }
  },
})
