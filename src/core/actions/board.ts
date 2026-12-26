import { z } from 'zod'
import { boardOf, type BoardOfRows } from '../../shared/boardOf'
import type { Rows, Table } from '../../shared/changes'
import { inputPorts, type Port } from '../../shared/ports'
import type { Kind, Model } from '../../shared/types'
import type { KnownModels } from '../models'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'

/** What the Actions on a Board share. */

export type NodeOnBoard = BoardOfRows['nodes'][number]

export const newId = z.uuid('An id you choose has to be a UUID.').optional()
  .describe('A UUID for what is created, so that Actions sent together can refer to it. Left out, the app chooses one.')
export const nodeId = z.string().describe('The id of the Node.')
export const resultId = z.string().describe('The id of the Result.')
export const x = z.number().describe('Where its left edge is on the Board. A Node is about 290 wide.')
export const y = z.number().describe('Where its top edge is on the Board, growing downwards.')

export const KIND_NAMES: Record<Kind, string> = { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }
/** The name of a Node in a sentence. It may have been left empty. */
export const nameOf = (node: { name: string; kind: Kind }): string => node.name.trim() || KIND_NAMES[node.kind]
export const countOf = (count: number, thing: string): string => `${count} ${thing}${count === 1 ? '' : 's'}`

const THINGS = { projects: 'Project', nodes: 'Node', links: 'Link', results: 'Result', modelGroups: 'Model group' }

export async function existing<T extends keyof typeof THINGS>(rows: RowStore, table: T, id: string): Promise<Rows[T]> {
  const row = await rows.get(table, id)
  if (!row) throw new Refusal(`This ${THINGS[table]} no longer exists.`)
  return row
}

/** The id the caller chose, if nothing has it yet, or a new one. */
export async function idFor(rows: RowStore, table: Table, chosen: string | undefined): Promise<string> {
  if (chosen && (await rows.get(table, chosen))) throw new Refusal('This id is already used. Choose another one.')
  return chosen ?? crypto.randomUUID()
}

/** The Node and the whole Board it is on. */
export async function nodeOnBoard(rows: RowStore, id: string): Promise<{ node: NodeOnBoard; board: BoardOfRows }> {
  const { projectId } = await existing(rows, 'nodes', id)
  const board = boardOf({
    nodes: await rows.all('nodes', { projectId }),
    links: await rows.all('links', { projectId }),
    attachedAssets: await rows.all('attachedAssets', { projectId }),
    results: await rows.all('results', { projectId }),
  }, projectId)
  return { node: board.nodes.find((each) => each.id === id)!, board }
}

/** The Model of a media Node with its description. */
export async function modelOf(models: KnownModels, node: Rows['nodes']): Promise<Model> {
  if (!node.modelId) throw new Refusal(`Choose a Model for "${nameOf(node)}" first.`)
  const model = await models.describe(node.modelId)
  if (model) return model
  const name = (await models.find(node.modelId))?.name ?? node.modelId
  throw new Refusal(`The settings of ${name} could not be read from Higgsfield. Check your connection and try again.`)
}

/** The Ports the Node has now, and what offers them, for a sentence. */
export async function portsOf(models: KnownModels, node: NodeOnBoard, board: BoardOfRows): Promise<{ ports: Port[]; owner: string }> {
  if (node.kind === 'text') return { ports: inputPorts(node, undefined, board.links), owner: 'A Text Node' }
  const model = await modelOf(models, node)
  return { ports: inputPorts(node, model, board.links), owner: model.name }
}

/** Empties a Port that takes one file, except for what is given. It holds either a Link or an Asset. */
export async function emptyPort(rows: RowStore, node: { id: string; projectId: string }, port: string, except?: string): Promise<void> {
  for (const link of await rows.all('links', { projectId: node.projectId, to: node.id, port })) {
    if (link.id !== except) await rows.remove('links', link.id)
  }
  for (const attached of await rows.all('attachedAssets', { projectId: node.projectId, nodeId: node.id, port })) {
    if (attached.id !== except) await rows.remove('attachedAssets', attached.id)
  }
}
