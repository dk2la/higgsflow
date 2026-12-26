import { z } from 'zod'
import type { Rows } from '../../shared/changes'
import { defaultPort } from '../../shared/ports'
import type { KnownModels } from '../models'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction } from './action'
import { emptyPort, existing, KIND_NAMES, nameOf, nodeId, nodeOnBoard, portsOf, resultId } from './board'

const portName = z.string().describe('The name of the Port, such as "start_image".')

/** Puts a Result straight into a Port. Using it is a reason to keep it, so it becomes an Asset. Returns the Port's label. */
export async function attach(
  rows: RowStore, models: KnownModels, result: Rows['results'], toNode: string, aimedAt: string | undefined,
): Promise<string> {
  const { node, board } = await nodeOnBoard(rows, toNode)
  if (result.projectId !== node.projectId) throw new Refusal('This Result is in another Project.')
  const { ports, owner } = await portsOf(models, node, board)
  const port = aimedAt === undefined ? defaultPort(ports, result.kind) : ports.find((each) => each.id === aimedAt)
  if (!port || port.unsupported) {
    throw new Refusal(aimedAt === undefined
      ? `${owner} takes no ${KIND_NAMES[result.kind]} input.`
      : `${owner} has no "${port?.label ?? aimedAt}" input.`)
  }
  if (port.kind !== result.kind) {
    throw new Refusal(`"${port.label}" takes ${KIND_NAMES[port.kind]}, and "${result.name}" is ${KIND_NAMES[result.kind]}.`)
  }
  const [there] = await rows.all('attachedAssets', { projectId: node.projectId, nodeId: node.id, port: port.id, resultId: result.id })
  if (!port.many) await emptyPort(rows, node, port.id, there?.id)
  // Whichever came last is the newest, also when it was there before.
  const position = await rows.nextPosition()
  if (there) await rows.update('attachedAssets', there.id, { position })
  else {
    await rows.insert('attachedAssets', {
      id: crypto.randomUUID(), projectId: node.projectId, nodeId: node.id, port: port.id, resultId: result.id, position,
    })
  }
  await rows.update('results', result.id, { status: 'kept' })
  return port.label
}

export const putInPort = defineAction({
  name: 'put_in_port',
  description: 'Puts a Result of the same Project straight into a Port, without a Link, and keeps it. In a Port that takes one file, it replaces what was there.',
  input: z.strictObject({
    nodeId, resultId,
    port: portName.optional().describe('The name of the Port, such as "start_image". Left out, the first that fits is used, references before frames.'),
  }),
  async run({ input, rows, models }) {
    const node = await existing(rows, 'nodes', input.nodeId)
    const result = await existing(rows, 'results', input.resultId)
    const port = await attach(rows, models, result, node.id, input.port)
    return { summary: `put ${result.name} into ${port} of ${nameOf(node)}` }
  },
})

export const takeOutOfPort = defineAction({
  name: 'take_out_of_port',
  description: 'Takes an Asset that was put straight into a Port out of it. The Asset stays in the Project.',
  input: z.strictObject({ nodeId, resultId, port: portName }),
  async run({ input: { nodeId, resultId, port }, rows }) {
    const node = await existing(rows, 'nodes', nodeId)
    const result = await existing(rows, 'results', resultId)
    const [attached] = await rows.all('attachedAssets', { projectId: node.projectId, nodeId, port, resultId })
    if (!attached) throw new Refusal(`"${result.name}" is not in this Port.`)
    await rows.remove('attachedAssets', attached.id)
    return { summary: `take ${result.name} out of ${nameOf(node)}` }
  },
})
