import type { AskedAction } from '../../../core/actions'
import { favouriteModel } from '../../../shared/models'
import { canLink, defaultPort, inputPorts, type Port } from '../../../shared/ports'
import type { BoardNode, Kind } from '../../../shared/types'
import { currentProject, findModel, listedModels, useCopy, type OpenProject } from '../copy'
import { act, actTogether, newId } from './act'
import { addNode, showNode } from './nodes'

const portsOf = (project: OpenProject, node: BoardNode) => inputPorts(node, findModel(node.modelId), project.links)

/** Whether a Link fits, to show while the user is dragging one. */
export function mayLink(fromId: string, toId: string, portId: string): boolean {
  const project = currentProject()
  const from = project.nodes.find((node) => node.id === fromId)
  const to = project.nodes.find((node) => node.id === toId)
  if (!from || !to) return false
  return canLink(from, to, portsOf(project, to).find((port) => port.id === portId), project.links)
}

export const linkNodes = (from: string, to: string, port: string): Promise<boolean> => act('link', { from, to, port }, to)

/** The Port of a Node that does not exist yet. `undefined` also when its Model is not described yet. */
function portOfNew(kind: Kind, from: Kind): Port | undefined {
  const modelId = kind === 'text' ? null : favouriteModel(kind, listedModels(), useCopy.getState().rows?.modelGroups ?? [])
  const node: BoardNode = { id: '', kind, name: '', text: '', modelId, settings: {}, variants: 1, x: 0, y: 0 }
  return defaultPort(inputPorts(node, findModel(modelId), []), from)
}

/** Adds a Node linked to another, at whichever Port fits. */
export async function addLinkedNode(kind: Kind, { x, y }: { x: number; y: number }, fromId: string): Promise<void> {
  const project = currentProject()
  const from = project.nodes.find((node) => node.id === fromId)
  if (!from) return addNode(kind, { x, y })
  const id = newId()
  const add: AskedAction = { action: 'add_node', input: { id, projectId: project.id, kind, x, y } }
  const port = portOfNew(kind, from.kind)
  if (port) {
    if (await actTogether([add, { action: 'link', input: { from: fromId, to: id, port: port.id } }])) showNode(id, true)
    return
  }
  // Nothing fits, or the Model has to be read first. The Node is worth having either way, and says why it is not linked.
  if (!(await actTogether([add]))) return
  showNode(id, true)
  await act('link', { from: fromId, to: id }, id)
}

/** The Port a Result would go into: the one aimed at if it fits, else the first that does. */
export function portFor(nodeId: string, kind: Kind, aimedAt?: string): Port | undefined {
  const project = currentProject()
  const node = project.nodes.find((each) => each.id === nodeId)
  if (!node) return undefined
  const ports = portsOf(project, node)
  if (aimedAt) return ports.find((port) => port.id === aimedAt && port.kind === kind && !port.unsupported)
  return defaultPort(ports, kind)
}

/** Puts a Result straight into a Port. Using it is a reason to keep it, so it becomes an Asset. */
export const attach = (nodeId: string, resultId: string, port?: string): Promise<boolean> =>
  act('put_in_port', { nodeId, resultId, port }, nodeId)

export const detach = (nodeId: string, port: string, resultId: string): Promise<boolean> =>
  act('take_out_of_port', { nodeId, port, resultId }, nodeId)

/** Deletes what is selected. Links of a deleted Node go with it, so they are not named again. */
export function removeSelected(nodeIds: string[], links: { id: string; source: string; target: string }[]): void {
  const ids = links.filter((link) => !nodeIds.includes(link.source) && !nodeIds.includes(link.target)).map((link) => link.id)
  const asked: AskedAction[] = []
  if (nodeIds.length) asked.push({ action: 'delete_nodes', input: { ids: nodeIds } })
  if (ids.length) asked.push({ action: 'unlink', input: { ids } })
  if (asked.length) void actTogether(asked)
}
