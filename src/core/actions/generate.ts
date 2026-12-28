import { z } from 'zod'
import { fingerprint, fullText, linkedAssets, problems, runParams } from '../../shared/board'
import { takesVoice } from '../../shared/params'
import { missingVoiceOf } from '../../shared/voices'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { modelOf, nameOf, nodeId, nodeOnBoard } from './board'

export const generate = defineAction({
  name: 'generate',
  description: 'Starts a Run: generates as many Results as the Node has variants, which takes Credits. Returns the id of the Run at once; the Results arrive later.',
  input: z.strictObject({ id: nodeId }),
  undoable: 'stays',
  async run({ input, rows, models, credits, isMissing, now }) {
    const { node, board } = await nodeOnBoard(rows, input.id)
    const { projectId } = node
    if (node.kind === 'text') throw new Refusal('A Text Node cannot generate. Link it to a Node that can.')
    if ((await rows.all('runs', { projectId, nodeId: node.id, state: 'running' })).length) {
      throw new Refusal(`"${nameOf(node)}" is already generating.`)
    }
    const model = await modelOf(models, node)
    const found = problems(board, node, model)
    const needed = new Set(Object.values(linkedAssets(board, node, model)).flat().map((asset) => asset.id))
    for (const asset of board.results.filter(({ id }) => needed.has(id))) {
      if (await isMissing(asset)) {
        found.push(`The file "${asset.file ?? asset.name}" is missing from the folder of this Project. Put it back, or use another Asset.`)
      }
    }
    const missing = missingVoiceOf(node, model, await rows.all('voices'))
    if (missing) found.push(missing)
    if (found.length) throw new Refusal(found)

    // Everything is fixed now: the user may go on editing while it runs.
    const settings = runParams(board, node, model)
    const id = crypto.randomUUID()
    await rows.insert('runs', {
      id, projectId, nodeId: node.id, state: 'running', kind: model.kind, name: node.name, prompt: fullText(board, node),
      modelId: model.id, modelName: model.name, settings, credits: credits(model.kind, settings),
      madeFrom: fingerprint(board, node, model), count: node.variants, startedAt: now, position: await rows.nextPosition(),
    })
    const voice = takesVoice(model) && node.voice && (await rows.get('voices', node.voice.id))
    if (voice) await rows.update('voices', voice.id, { usedAt: now })
    return { summary: `generate ${nameOf(node)}`, result: { id } }
  },
})
