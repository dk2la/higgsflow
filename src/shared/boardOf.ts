import type { Rows, Snapshot } from './changes'
import { portOfParam } from './ports'
import type { Board } from './types'

export type BoardTables = Pick<Snapshot['rows'], 'nodes' | 'links' | 'attachedAssets' | 'results'>
/** A Board made of rows. Its Nodes, Links and Results still have the fields of their rows. */
export interface BoardOfRows extends Board {
  nodes: (Rows['nodes'] & Board['nodes'][number])[]
  links: Rows['links'][]
  results: Rows['results'][]
}

/** The Board of a Project in the shape the Board logic works with. */
export function boardOf(rows: BoardTables, projectId: string): BoardOfRows {
  const own = <Each extends { projectId: string }>(all: Each[]) => all.filter((each) => each.projectId === projectId)
  // Without a prototype, so that a Port of any name is only what was put in here.
  const attached = new Map<string, Record<string, string[]>>()
  for (const { nodeId, port, resultId } of own(rows.attachedAssets)) {
    const ports = attached.get(nodeId) ?? (Object.create(null) as Record<string, string[]>)
    attached.set(nodeId, ports)
    ;(ports[port] ??= []).push(resultId)
  }
  return {
    nodes: own(rows.nodes).map((node) => ({ ...node, ...(attached.has(node.id) && { attached: attached.get(node.id) }) })),
    // Earlier versions had two Ports for the text.
    links: own(rows.links).map((link) => (portOfParam(link.port) === link.port ? link : { ...link, port: portOfParam(link.port) })),
    results: own(rows.results),
  }
}
