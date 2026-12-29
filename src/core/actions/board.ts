import { z } from 'zod'
import { boardOf, type BoardOfRows } from '../../shared/boardOf'
import type { Rows, Table } from '../../shared/changes'
import { LONGEST_TEXT, tooLong } from '../../shared/board'
import { KIND_NAMES } from '../../shared/names'
import { defaultPort, inputPorts, type Port } from '../../shared/ports'
import type { Board, Kind, Model } from '../../shared/types'
import type { KnownModels } from '../models'
import type { Context } from './action'
import { Refusal } from '../refusal'
import type { Reads, RowStore } from '../rows'

/** What the Actions on a Board share. */

export type NodeOnBoard = BoardOfRows['nodes'][number]

export const newId = z.uuid('An id you choose has to be a UUID.').optional()
  .describe('A UUID for what is created, so that Actions sent together can refer to it. Left out, the app chooses one.')
export const nodeId = z.string().describe('The id of the Node.')
export const resultId = z.string().describe('The id of the Result.')
export const x = z.number().describe('Where its left edge is on the Board. A Node is about 290 wide.')
export const y = z.number().describe('Where its top edge is on the Board, growing downwards.')

/** The name of a Node in a sentence. It may have been left empty. */
export const nameOf = (node: { name: string; kind: Kind }): string => node.name.trim() || KIND_NAMES[node.kind]
export const countOf = (count: number, thing: string): string => `${count} ${thing}${count === 1 ? '' : 's'}`

const THINGS = { projects: 'Project', nodes: 'Node', links: 'Link', runs: 'Run', jobs: 'Job', results: 'Result', modelGroups: 'Model group' }

export async function existing<T extends keyof typeof THINGS>(rows: Reads, table: T, id: string): Promise<Rows[T]> {
  const row = await rows.get(table, id)
  if (!row) throw new Refusal(`This ${THINGS[table]} no longer exists.`)
  return row
}

/** The id the caller chose, if nothing has it yet, or a new one. */
export async function idFor(rows: RowStore, table: Table, chosen: string | undefined): Promise<string> {
  if (chosen && (await rows.get(table, chosen))) throw new Refusal('This id is already used. Choose another one.')
  return chosen ?? crypto.randomUUID()
}

/** Saves the staged picture that was made from a Result. Like a picture put straight into a Port, it belongs to no Node. */
export async function savePicture(
  { input, rows, staged, place, newId, now }: Context<{ id?: string }>, from: Rows['results'], name: string, cameFrom: Rows['results']['cameFrom'],
): Promise<string> {
  const id = await idFor(rows, 'results', input.id ?? newId())
  const named = { kind: 'image', name } as const
  await rows.insert('results', {
    ...named, id, projectId: from.projectId, nodeId: '', runId: null, jobId: null, practice: false, status: 'kept', origin: 'file',
    ...(await place(staged[0]!, from.projectId, named)), cameFrom, seed: 0, prompt: '',
    modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, createdAt: now, position: await rows.nextPosition(),
  })
  return id
}

/** The Node and the whole Board it is on. */
export async function nodeOnBoard(rows: Reads, id: string): Promise<{ node: NodeOnBoard; board: BoardOfRows }> {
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
async function portsOf(models: KnownModels, node: NodeOnBoard, board: BoardOfRows): Promise<{ ports: Port[]; owner: string }> {
  if (node.kind === 'text') return { ports: inputPorts(node, undefined, board.links), owner: 'A Text Node' }
  const model = await modelOf(models, node)
  return { ports: inputPorts(node, model, board.links), owner: model.name }
}

/** The Port aimed at, else the first that fits something of this kind. Whether the kind fits one aimed at is still to be checked. */
export async function portFor(models: KnownModels, node: NodeOnBoard, board: BoardOfRows, kind: Kind, aimedAt: string | undefined): Promise<Port> {
  const { ports, owner } = await portsOf(models, node, board)
  const port = aimedAt === undefined ? defaultPort(ports, kind) : ports.find((each) => each.id === aimedAt)
  if (port && !port.unsupported) return port
  throw new Refusal(aimedAt === undefined ? `${owner} takes no ${KIND_NAMES[kind]} input.` : `${owner} has no "${port?.label ?? aimedAt}" input.`)
}

/** Refuses a change that makes the full text of a Node too long, be it far down the Links. */
export function needShortTexts(before: Pick<Board, 'nodes' | 'links'>, after: Pick<Board, 'nodes' | 'links'>): void {
  const node = tooLong(after, before)
  if (!node) return
  throw new Refusal(`The full text of "${nameOf(node)}", with what is passed down to it, would be longer than ${LONGEST_TEXT.toLocaleString('en-US')} characters. Shorten a text or remove a Link.`)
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
