import type { Rows, Snapshot } from './changes'
import type { Board } from './types'

export type BoardTables = Pick<Snapshot['rows'], 'nodes' | 'links' | 'attachedAssets' | 'results'>
/** A Board made of rows. Its Nodes, Links and Results still have the fields of their rows. */
export interface BoardOfRows extends Board {
  nodes: (Rows['nodes'] & Board['nodes'][number])[]
  links: Rows['links'][]
  results: (Rows['results'] & Board['results'][number])[]
}

/** The Board of a Project in the shape the Board logic works with. `src` is left empty: see `pictureId`. */
export function boardOf(rows: BoardTables, projectId: string): BoardOfRows {
  const own = <Each extends { projectId: string }>(all: Each[]) => all.filter((each) => each.projectId === projectId)
  const attached = new Map<string, Record<string, string[]>>()
  for (const { nodeId, port, resultId } of own(rows.attachedAssets)) {
    const ports = attached.get(nodeId) ?? {}
    attached.set(nodeId, ports)
    ;(ports[port] ??= []).push(resultId)
  }
  return {
    nodes: own(rows.nodes).map((node) => ({ ...node, ...(attached.has(node.id) && { attached: attached.get(node.id) }) })),
    links: own(rows.links),
    results: own(rows.results).map((result) => ({ ...result, src: null })),
  }
}
