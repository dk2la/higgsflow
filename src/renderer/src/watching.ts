import { useApprovals } from './approvals'
import { useView } from './view'

/** The name of an Agent on a Node, and why it is there. */
export interface Mark {
  agent: string
  why: 'asking'
}

/** Which Agent to name on a Node: the one that asks the user whether it may generate there. */
export function useMark(nodeId: string): Mark | null {
  const asking = useApprovals(({ approvals }) => approvals.find(({ runs }) => runs.some((run) => run.nodeId === nodeId))?.agent)
  return asking === undefined ? null : { agent: asking, why: 'asking' }
}

/** Selects Nodes and brings them into view, because the user wants to see them. */
export const showNodes = (ids: string[]): void => useView.setState({ changed: ids })
