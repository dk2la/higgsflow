import { z } from 'zod'
import { fingerprint, fullText, linkedAssets, missingFile, problems, runParams } from '../../shared/board'
import { creditsFor, inCredits, inCreditsLeft } from '../../shared/credits'
import { voiceIn } from '../../shared/runs'
import { missingVoiceOf } from '../../shared/voices'
import type { KnownModels } from '../models'
import type { Plan } from '../prices'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction, type Context } from './action'
import { modelOf, nameOf, nodeId, nodeOnBoard } from './board'

/** What a Run of this Node would be for now, and everything that keeps the Node from generating. */
export async function draftRun(
  rows: RowStore, models: KnownModels, filesMissing: Context<unknown>['missing'], id: string,
): Promise<{ plan: Plan; missing: string[] }> {
  const { node, board } = await nodeOnBoard(rows, id)
  if (node.kind === 'text') throw new Refusal('A Text Node cannot generate. Link it to a Node that can.')
  const model = await modelOf(models, node)
  const missing = problems(board, node, model)
  const needed = new Set(Object.values(linkedAssets(board, node, model)).flat().map((asset) => asset.id))
  for (const asset of board.results.filter((result) => needed.has(result.id))) {
    missing.push(...(await filesMissing(asset)).map(missingFile))
  }
  const noVoice = missingVoiceOf(node, model, await rows.all('voices'))
  if (noVoice) missing.push(noVoice)
  const plan = {
    projectId: node.projectId, nodeId: node.id, kind: model.kind, name: node.name, prompt: fullText(board, node), modelId: model.id,
    modelName: model.name, settings: runParams(board, node, model), madeFrom: fingerprint(board, node, model), count: node.variants,
  }
  return { plan, missing }
}

async function planRun(...from: Parameters<typeof draftRun>): Promise<Plan> {
  const { plan, missing } = await draftRun(...from)
  if (missing.length) throw new Refusal(missing)
  return plan
}

export const generate = defineAction({
  name: 'generate',
  description: 'Starts a Run: generates as many Results as the Node has variants, which takes Credits. It is refused if it takes more Credits now than you give. Returns the id of the Run at once; the Results arrive later.',
  input: z.strictObject({
    id: nodeId,
    credits: z.number().nonnegative().describe('The Credits that were shown for all Results of the Run together.'),
  }),
  undoable: 'stays',
  needsApproval: 'credits',
  async run({ input, rows, models, runs, practice, missing, now }) {
    const { node: { projectId, ...node } } = await nodeOnBoard(rows, input.id)
    if ((await rows.all('runs', { projectId, nodeId: node.id, state: 'running' })).length) {
      throw new Refusal(`"${nameOf(node)}" is already generating.`)
    }
    const { plan, price, left } = await runs.priced(node.id, () => planRun(rows, models, missing, node.id))
    if ('unknown' in price) throw new Refusal(`It is not known how many credits "${nameOf(node)}" takes, so nothing was sent. ${price.unknown}`, { problem: price.problem })
    const total = creditsFor(price.credits, plan.count)
    if (!runs.approved && total > creditsFor(input.credits, 1)) {
      throw new Refusal(input.credits
        ? `"${nameOf(node)}" takes ${inCredits(total)} now, not ${input.credits}. Nothing was sent.`
        : `"${nameOf(node)}" takes ${inCredits(total)}, which was not known before. Nothing was sent. Generate again if that is fine.`)
    }
    if (left !== null && total > left) {
      throw new Refusal(`"${nameOf(node)}" takes ${inCredits(total)}, but you have only ${inCreditsLeft(left)} left for it. Nothing was sent.`)
    }
    const id = crypto.randomUUID()
    await rows.insert('runs', {
      ...plan, id, state: 'running', credits: price.credits, practice, budgetId: null, startedAt: now, position: await rows.nextPosition(),
    })
    for (let job = 0; job < plan.count; job++) {
      await rows.insert('jobs', {
        id: crypto.randomUUID(), projectId, runId: id, state: 'waiting', sentAt: null, higgsfieldId: null, reason: null,
        position: await rows.nextPosition(),
      })
    }
    const spoken = voiceIn(plan.settings)
    if (spoken !== null && (await rows.get('voices', spoken))) await rows.update('voices', spoken, { usedAt: now })
    return { summary: `generate ${nameOf(node)}`, result: { id } }
  },
})
