import { openProject } from './actions/projects'
import { useApprovals } from './approvals'
import { findProject, useCopy } from './copy'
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

/** Shows these Nodes in their Project, wherever the user is. Those that are not there are left out. */
export function leadToNodes(projectId: string, ids: string[]): void {
  if (!useCopy.getState().rows?.projects.some(({ id }) => id === projectId)) return
  if (findProject()?.id !== projectId) openProject(projectId)
  useView.setState({ viewing: null, dialog: null })
  const there = findProject()!.nodes.map(({ id }) => id)
  const shown = ids.filter((id) => there.includes(id))
  if (shown.length) showNodes(shown)
}
